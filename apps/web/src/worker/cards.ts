import { and, asc, eq, gt, inArray, lte, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { AudioRef, DueCard, ReviewQueue, RetryView } from "@verbatim/contract";
import { ownCard } from "./access";
import { modelTake } from "./annotations";
import type { Db } from "./db/client";
import { annotations, cards, lessons, lines, retries, retryScores, users } from "./db/schema";
import { applyReview, DAY_MS, type Grade, type ScheduledState } from "./scheduling";
import type { User } from "./users";

/** How far ahead the queue counts cards coming due. */
const UPCOMING_WINDOW_DAYS = 7;

export const lessonAudioUrl = (lessonId: string) => `/api/lessons/${lessonId}/audio`;
export const retryAudioUrl = (retryId: string) => `/api/retries/${retryId}/audio`;

export function lessonAudio(lesson: {
  id: string;
  audioKey: string | null;
  audioDurationMs: number | null;
  audioOffsetMs: number | null;
}): AudioRef | null {
  if (lesson.audioKey === null) return null;
  return {
    url: lessonAudioUrl(lesson.id),
    durationMs: lesson.audioDurationMs,
    offsetMs: lesson.audioOffsetMs ?? 0,
  };
}

/** A student studies their own queue; a tutor sees their paired student's. */
const queueOwner = (user: User): string | null => (user.role === "student" ? user.id : user.partnerId);

/** The retries on the given cards, oldest first, each with its score. */
export async function retriesFor(db: Db, cardIds: SQLWrapper): Promise<Map<string, RetryView[]>> {
  const rows = await db
    .select({ retry: retries, score: retryScores })
    .from(retries)
    .leftJoin(retryScores, eq(retryScores.retryId, retries.id))
    .where(inArray(retries.cardId, cardIds))
    .orderBy(asc(retries.createdAt));
  const byCard = new Map<string, RetryView[]>();
  for (const { retry, score } of rows) {
    const view: RetryView = {
      id: retry.id,
      url: retryAudioUrl(retry.id),
      durationMs: retry.durationMs,
      createdAt: retry.createdAt,
      recordedBy: retry.recordedBy,
      score: score && {
        status: score.status,
        expectedText: score.expectedText,
        score: score.score,
        transcript: score.transcript,
        words: score.words ?? [],
        error: score.error,
      },
    };
    byCard.set(retry.cardId, [...(byCard.get(retry.cardId) ?? []), view]);
  }
  return byCard;
}

/** Card ids as a subquery or a list. A subquery keeps D1 under its bound-parameter cap. */

const author = alias(users, "author");
const tutor = alias(users, "tutor");
const student = alias(users, "student");

export async function reviewQueue(db: Db, user: User): Promise<ReviewQueue | null> {
  const studentId = queueOwner(user);
  if (studentId === null) return null;
  const now = Date.now();
  const isDue = and(eq(cards.studentId, studentId), lte(cards.dueAt, now));
  const rows = await db
    .select({
      card: cards,
      annotation: annotations,
      authorName: author.name,
      line: lines,
      lesson: lessons,
      tutorName: tutor.name,
      studentName: student.name,
    })
    .from(cards)
    .innerJoin(annotations, eq(annotations.id, cards.annotationId))
    .innerJoin(lines, eq(lines.id, annotations.lineId))
    .innerJoin(lessons, eq(lessons.id, cards.lessonId))
    .leftJoin(author, eq(author.id, annotations.authorId))
    .leftJoin(tutor, eq(tutor.id, lessons.tutorId))
    .leftJoin(student, eq(student.id, lessons.studentId))
    .where(isDue)
    .orderBy(asc(cards.dueAt), asc(lines.startMs));
  const takes = await retriesFor(db, db.select({ id: cards.id }).from(cards).where(isDue));

  const due: DueCard[] = rows.map(
    ({ card, annotation, authorName, line, lesson, tutorName, studentName }) => ({
      id: card.id,
      dueAt: card.dueAt,
      interval: card.interval,
      ease: card.ease,
      repetitions: card.repetitions,
      lapses: card.lapses,
      lastReviewedAt: card.lastReviewedAt,
      lastGrade: card.lastGrade,
      annotation: {
        id: annotation.id,
        type: annotation.type,
        note: annotation.note,
        correction: annotation.correction,
        charStart: annotation.charStart,
        charEnd: annotation.charEnd,
        authorName,
        source: annotation.source,
        createdAt: annotation.createdAt,
        model: modelTake(annotation),
      },
      line: {
        text: line.text,
        startMs: line.startMs,
        endMs: line.endMs,
        speakerName:
          (line.speakerId === lesson.tutorId
            ? tutorName
            : line.speakerId === lesson.studentId
              ? studentName
              : null) ?? line.speakerLabel,
      },
      lesson: { id: lesson.id, startedAt: lesson.startedAt, audio: lessonAudio(lesson) },
      retries: takes.get(card.id) ?? [],
    }),
  );

  const horizon = now + UPCOMING_WINDOW_DAYS * DAY_MS;
  const ahead = await db
    .select({
      total: sql<number>`count(*)`,
      withinWeek: sql<number>`coalesce(sum(${cards.dueAt} <= ${horizon}), 0)`,
      nextDueAt: sql<number | null>`min(${cards.dueAt})`,
    })
    .from(cards)
    .where(and(eq(cards.studentId, studentId), gt(cards.dueAt, now)))
    .get();
  return {
    due,
    upcoming: {
      total: ahead?.total ?? 0,
      withinWeek: ahead?.withinWeek ?? 0,
      nextDueAt: ahead?.nextDueAt ?? null,
    },
  };
}

/** Records an SM-2 grade. The grade is the only input to the new schedule. */
export async function gradeCard(db: Db, user: User, cardId: string, grade: Grade): Promise<ScheduledState> {
  const { card } = await ownCard(db, user, cardId);
  const now = Date.now();
  const next = applyReview(card, grade, now);
  await db
    .update(cards)
    .set({ ...next, lastReviewedAt: now, lastGrade: grade })
    .where(eq(cards.id, card.id));
  return next;
}
