import { and, asc, eq, inArray, isNotNull, ne, or, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { AccountExport, Role } from "@verbatim/contract";
import { batch, type Db } from "./db/client";
import {
  agendaItems,
  annotations,
  apiTokens,
  cards,
  lessons,
  lines,
  practiceTakes,
  retries,
  retryScores,
  runs,
  users,
} from "./db/schema";
import { Refused } from "./errors";
import { leavePartner } from "./pairing";
import type { User } from "./users";

const STAND_IN_NAMES: Record<Role, string> = { tutor: "Former tutor", student: "Former student" };

/** R2 deletes take at most 1000 keys a call. */
async function deleteObjects(bucket: R2Bucket, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
}

const keysOf = (rows: { key: string | null }[]) => rows.flatMap((row) => (row.key === null ? [] : [row.key]));

/** Every R2 object that belongs to the given lessons and goes with their rows. */
async function lessonObjectKeys(db: Db, lessonIds: SQLWrapper): Promise<string[]> {
  const items = db
    .select({ id: agendaItems.id })
    .from(agendaItems)
    .where(inArray(agendaItems.lessonId, lessonIds));
  const lessonCards = db.select({ id: cards.id }).from(cards).where(inArray(cards.lessonId, lessonIds));
  const groups = await Promise.all([
    db.select({ key: lessons.audioKey }).from(lessons).where(inArray(lessons.id, lessonIds)),
    db.select({ key: runs.wordsKey }).from(runs).where(inArray(runs.lessonId, lessonIds)),
    db
      .select({ key: practiceTakes.audioKey })
      .from(practiceTakes)
      .where(inArray(practiceTakes.agendaItemId, items)),
    db.select({ key: retries.audioKey }).from(retries).where(inArray(retries.cardId, lessonCards)),
    db
      .select({ key: annotations.modelAudioKey })
      .from(annotations)
      .where(inArray(annotations.lessonId, lessonIds)),
  ]);
  return groups.flatMap(keysOf);
}

/**
 * Deletes what the person made for themselves and leaves a stand-in row.
 *
 * A lesson belongs to two people, so its transcript, recording and the notes
 * on it stay with a partner who keeps the account, credited to "Former tutor"
 * or "Former student". The person's own study goes: their cards, retries,
 * practice takes and model takes. A lesson whose other person is already gone
 * is deleted whole. The address is freed, so the same Google account can sign
 * up again as someone new.
 */
export async function deleteAccount(db: Db, bucket: R2Bucket, user: User): Promise<void> {
  if (user.partnerId) await leavePartner(db, bucket, user);

  const mine = or(eq(lessons.tutorId, user.id), eq(lessons.studentId, user.id));
  const orphaned = db
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(
      users,
      and(
        ne(users.id, user.id),
        or(eq(users.id, lessons.tutorId), eq(users.id, lessons.studentId)),
        isNotNull(users.deletedAt),
      ),
    )
    .where(mine);
  const ownCards = db.select({ id: cards.id }).from(cards).where(eq(cards.studentId, user.id));
  const standIn = user.role ? STAND_IN_NAMES[user.role] : "Former member";

  const keys = [
    ...(await lessonObjectKeys(db, orphaned)),
    ...keysOf(
      await db
        .select({ key: practiceTakes.audioKey })
        .from(practiceTakes)
        .where(eq(practiceTakes.recordedBy, user.id)),
    ),
    ...keysOf(
      await db
        .select({ key: retries.audioKey })
        .from(retries)
        .where(or(eq(retries.recordedBy, user.id), inArray(retries.cardId, ownCards))),
    ),
    ...keysOf(
      await db
        .select({ key: annotations.modelAudioKey })
        .from(annotations)
        .where(and(eq(annotations.authorId, user.id), isNotNull(annotations.modelAudioKey))),
    ),
  ];

  await batch(db, [
    db.delete(lessons).where(inArray(lessons.id, orphaned)),
    db.delete(practiceTakes).where(eq(practiceTakes.recordedBy, user.id)),
    db.delete(retries).where(eq(retries.recordedBy, user.id)),
    db.delete(cards).where(eq(cards.studentId, user.id)),
    db
      .update(annotations)
      .set({ modelAudioKey: null, modelDurationMs: null })
      .where(eq(annotations.authorId, user.id)),
    db.delete(apiTokens).where(eq(apiTokens.userId, user.id)),
    // The caption label is the person's Meet name.
    db.update(lines).set({ speakerLabel: standIn }).where(eq(lines.speakerId, user.id)),
    db
      .update(users)
      .set({
        name: standIn,
        email: `deleted-${user.id}@deleted.invalid`,
        picture: null,
        inviteCode: null,
        partnerId: null,
        recordingConsent: null,
        deletedAt: Date.now(),
        sessionVersion: sql`${users.sessionVersion} + 1`,
      })
      .where(eq(users.id, user.id)),
  ]);
  await deleteObjects(bucket, [...new Set(keys)]);
}

/** Checks the typed confirmation before a deletion. */
export function confirmDeletion(user: User, typed: string): void {
  if (typed.trim().toLowerCase() !== user.email) throw new Refused("Type your email address to confirm");
}

/** Everything the person can read, as one JSON document. Recordings stay on the site. */
export async function exportAccount(db: Db, user: User): Promise<AccountExport> {
  const tutor = alias(users, "tutor");
  const student = alias(users, "student");
  const mine = or(eq(lessons.tutorId, user.id), eq(lessons.studentId, user.id));
  const lessonIds = db.select({ id: lessons.id }).from(lessons).where(mine);

  const [lessonRows, agendaRows, lineRows, noteRows, cardRows, practiceRows, retryRows] = await Promise.all([
    db
      .select({
        id: lessons.id,
        title: lessons.title,
        startedAt: lessons.startedAt,
        endedAt: lessons.endedAt,
        status: lessons.status,
        tutorName: tutor.name,
        studentName: student.name,
      })
      .from(lessons)
      .innerJoin(tutor, eq(tutor.id, lessons.tutorId))
      .innerJoin(student, eq(student.id, lessons.studentId))
      .where(mine)
      .orderBy(asc(lessons.startedAt)),
    db
      .select({
        lessonId: agendaItems.lessonId,
        kind: agendaItems.kind,
        text: agendaItems.text,
        body: agendaItems.body,
      })
      .from(agendaItems)
      .where(inArray(agendaItems.lessonId, lessonIds))
      .orderBy(asc(agendaItems.createdAt)),
    db
      .select({
        lessonId: lines.lessonId,
        speaker: lines.speakerLabel,
        text: lines.text,
        startMs: lines.startMs,
        endMs: lines.endMs,
      })
      .from(lines)
      .where(inArray(lines.lessonId, lessonIds))
      .orderBy(asc(lines.ord)),
    db
      .select({
        lessonId: annotations.lessonId,
        lineOrder: lines.ord,
        type: annotations.type,
        note: annotations.note,
        correction: annotations.correction,
        author: users.name,
        createdAt: annotations.createdAt,
      })
      .from(annotations)
      .innerJoin(lines, eq(lines.id, annotations.lineId))
      .innerJoin(users, eq(users.id, annotations.authorId))
      .where(inArray(annotations.lessonId, lessonIds))
      .orderBy(asc(annotations.createdAt)),
    db
      .select({
        lessonId: cards.lessonId,
        note: annotations.note,
        dueAt: cards.dueAt,
        repetitions: cards.repetitions,
        lastGrade: cards.lastGrade,
      })
      .from(cards)
      .innerJoin(annotations, eq(annotations.id, cards.annotationId))
      .where(eq(cards.studentId, user.id))
      .orderBy(asc(cards.dueAt)),
    db
      .select({
        durationMs: practiceTakes.durationMs,
        score: practiceTakes.score,
        createdAt: practiceTakes.createdAt,
      })
      .from(practiceTakes)
      .where(eq(practiceTakes.recordedBy, user.id)),
    db
      .select({ durationMs: retries.durationMs, score: retryScores.score, createdAt: retries.createdAt })
      .from(retries)
      .leftJoin(retryScores, eq(retryScores.retryId, retries.id))
      .where(eq(retries.recordedBy, user.id)),
  ]);

  const agenda = byLesson(agendaRows);
  const transcript = byLesson(lineRows);
  const notes = byLesson(noteRows);

  return {
    exportedAt: Date.now(),
    account: { name: user.name, email: user.email, role: user.role },
    lessons: lessonRows.map((lesson) => ({
      ...lesson,
      agenda: agenda.get(lesson.id) ?? [],
      lines: transcript.get(lesson.id) ?? [],
      notes: notes.get(lesson.id) ?? [],
    })),
    cards: cardRows,
    takes: [
      ...practiceRows.map((take) => ({ kind: "practice" as const, ...take })),
      ...retryRows.map((take) => ({ kind: "retry" as const, ...take })),
    ].toSorted((a, b) => a.createdAt - b.createdAt),
  };
}

function byLesson<T extends { lessonId: string }>(rows: T[]): Map<string, Omit<T, "lessonId">[]> {
  const map = new Map<string, Omit<T, "lessonId">[]>();
  for (const { lessonId, ...rest } of rows) {
    const list = map.get(lessonId);
    if (list) list.push(rest);
    else map.set(lessonId, [rest]);
  }
  return map;
}
