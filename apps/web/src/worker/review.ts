import { asc, desc, eq, inArray } from "drizzle-orm";
import type { AnnotationView, Review, RunView, SegmentView, SuggestionView } from "@verbatim/contract";
import { isLive, ownLesson } from "./access";
import { agendaOf } from "./agenda";
import { modelTake } from "./annotations";
import { lessonAudio } from "./cards";
import type { Db } from "./db/client";
import { heardWordsUrl } from "./scoring";
import { annotations, lines, questions, runs, segments, suggestions, users } from "./db/schema";
import type { User } from "./users";

/** Everything the review page shows for one lesson. */
export async function getReview(db: Db, user: User, lessonId: string): Promise<Review> {
  const lesson = await ownLesson(db, user, lessonId);
  const isTutor = lesson.tutorId === user.id;
  const editable = isLive(lesson, user);

  const [people, lineRows, annotationRows, segmentRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, [lesson.tutorId, lesson.studentId])),
    db.select().from(lines).where(eq(lines.lessonId, lesson.id)).orderBy(asc(lines.ord)),
    db
      .select({ annotation: annotations, authorName: users.name })
      .from(annotations)
      .leftJoin(users, eq(users.id, annotations.authorId))
      .where(eq(annotations.lessonId, lesson.id))
      .orderBy(asc(annotations.createdAt)),
    db
      .select({ segment: segments, question: questions, rubricAuthorName: users.name })
      .from(segments)
      .leftJoin(questions, eq(questions.id, segments.questionId))
      .leftJoin(users, eq(users.id, segments.rubricAuthorId))
      .where(eq(segments.lessonId, lesson.id))
      .orderBy(asc(segments.startOrd)),
  ]);
  const names = new Map(people.map((person) => [person.id, person.name]));

  return {
    lesson: {
      id: lesson.id,
      title: lesson.title,
      startedAt: lesson.startedAt,
      endedAt: lesson.endedAt,
      status: lesson.status,
      tutorId: lesson.tutorId,
      studentId: lesson.studentId,
      tutorName: names.get(lesson.tutorId) ?? null,
      studentName: names.get(lesson.studentId) ?? null,
      viewerId: user.id,
      viewerRole: isTutor ? "tutor" : "student",
      readOnly: !editable,
    },
    audio: lessonAudio(lesson),
    heardWordsUrl: await heardWordsUrl(db, lesson.id),
    agenda: await agendaOf(db, user, lesson.id, editable),
    lines: lineRows.map((line) => ({
      id: line.id,
      speakerId: line.speakerId,
      speakerLabel: line.speakerLabel,
      speakerName: (line.speakerId === null ? undefined : names.get(line.speakerId)) ?? line.speakerLabel,
      text: line.text,
      startMs: line.startMs,
      endMs: line.endMs,
      order: line.ord,
    })),
    annotations: annotationRows.map(({ annotation, authorName }): AnnotationView => ({
      id: annotation.id,
      lineId: annotation.lineId,
      type: annotation.type,
      note: annotation.note,
      correction: annotation.correction,
      charStart: annotation.charStart,
      charEnd: annotation.charEnd,
      authorId: annotation.authorId,
      authorName,
      isOwn: editable && annotation.authorId === user.id,
      source: annotation.source,
      createdAt: annotation.createdAt,
      model: modelTake(annotation),
    })),
    analysis: isTutor ? await analysisOf(db, lesson.id) : null,
    segments: segmentRows.map(({ segment, question, rubricAuthorName }): SegmentView => ({
      id: segment.id,
      questionId: segment.questionId,
      question:
        question === null
          ? null
          : {
              id: question.id,
              topic: question.topic,
              difficulty: question.difficulty,
              prompt: question.prompt,
              tags: question.tags,
            },
      startLineId: segment.startLineId,
      endLineId: segment.endLineId,
      startOrder: segment.startOrd,
      endOrder: segment.endOrd,
      createdAt: segment.createdAt,
      rubric:
        segment.rubric === null
          ? null
          : {
              ...segment.rubric,
              authorName: rubricAuthorName,
              updatedAt: segment.rubricUpdatedAt ?? segment.createdAt,
            },
    })),
  };
}

async function analysisOf(db: Db, lessonId: string): Promise<NonNullable<Review["analysis"]>> {
  const [run, rows] = await Promise.all([
    db.select().from(runs).where(eq(runs.lessonId, lessonId)).orderBy(desc(runs.requestedAt)).limit(1).get(),
    db.select().from(suggestions).where(eq(suggestions.lessonId, lessonId)),
  ]);
  const pending = rows
    .filter((row) => row.status === "pending")
    .toSorted((a, b) => (a.confidence ?? 1) - (b.confidence ?? 1))
    .map((row): SuggestionView => ({
      id: row.id,
      lineId: row.lineId,
      note: row.note,
      charStart: row.charStart,
      charEnd: row.charEnd,
      confidence: row.confidence,
      createdAt: row.createdAt,
    }));
  return {
    run: run === undefined ? null : runView(run),
    suggestions: pending,
    confirmedCount: rows.filter((row) => row.status === "confirmed").length,
    dismissedCount: rows.filter((row) => row.status === "dismissed").length,
  };
}

export const runView = (run: typeof runs.$inferSelect): RunView => ({
  id: run.id,
  status: run.status,
  requestedAt: run.requestedAt,
  completedAt: run.completedAt,
  error: run.error,
  wordsRead: run.wordsRead,
  suggestionsCreated: run.suggestionsCreated,
});
