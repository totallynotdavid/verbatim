import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { LessonStatus, LessonSummary } from "../shared/model";
import { ownLesson, type Lesson } from "./access";
import { batch, type Db } from "./db/client";
import { annotations, lessons, lines, users } from "./db/schema";
import { conflict, notFound, Refused } from "./errors";
import { audioTypeOf, putAudio, serveObject } from "./storage";

/** About an hour of compressed speech. */
export const MAX_LESSON_BYTES = 100_000_000;
import { findUser, type User } from "./users";

/** Starts a recording with the pair's current consent, which the lesson keeps. */
export async function startLesson(db: Db, user: User): Promise<{ id: string }> {
  if (!user.partnerId) throw new Refused("Not paired with a tutor/student yet");
  const partner = await findUser(db, user.partnerId);
  if (!partner) throw new Refused("Paired user no longer exists");
  if (!user.role || !partner.role) throw new Refused("Both users must have a role set");
  if (user.role === partner.role) throw new Refused("A lesson session needs one tutor and one student");
  const [tutor, student] = user.role === "tutor" ? [user, partner] : [partner, user];
  if (!tutor.standingConsent || !student.standingConsent) {
    throw new Refused(
      "Both tutor and student must have standing consent to recording before a session can start",
    );
  }
  const id = crypto.randomUUID();
  await db.insert(lessons).values({
    id,
    tutorId: tutor.id,
    studentId: student.id,
    startedAt: Date.now(),
    status: "recording",
    consentTutor: true,
    consentStudent: true,
  });
  return { id };
}

/** The user's lessons, newest first. */
export async function listLessons(db: Db, user: User): Promise<LessonSummary[]> {
  const rows = await db
    .select({
      lesson: lessons,
      annotationCount: db.$count(annotations, eq(annotations.lessonId, lessons.id)),
    })
    .from(lessons)
    .where(or(eq(lessons.tutorId, user.id), eq(lessons.studentId, user.id)))
    .orderBy(desc(lessons.startedAt));
  const partnerIds = [
    ...new Set(rows.map(({ lesson }) => (lesson.tutorId === user.id ? lesson.studentId : lesson.tutorId))),
  ];
  const names = new Map(
    partnerIds.length === 0
      ? []
      : (
          await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, partnerIds))
        ).map((row) => [row.id, row.name]),
  );
  return rows.map(({ lesson, annotationCount }) => {
    const isTutor = lesson.tutorId === user.id;
    return {
      id: lesson.id,
      startedAt: lesson.startedAt,
      endedAt: lesson.endedAt,
      status: lesson.status,
      hasAudio: lesson.audioKey !== null,
      audioDurationMs: lesson.audioDurationMs,
      annotationCount,
      partnerName: names.get(isTutor ? lesson.studentId : lesson.tutorId) ?? null,
      viewerRole: isTutor ? "tutor" : "student",
    };
  });
}

/** Stops the capture. A second stop changes nothing. */
export async function finishCapture(db: Db, user: User, lessonId: string): Promise<LessonStatus> {
  const lesson = await ownLesson(db, user, lessonId);
  if (lesson.status !== "recording") return lesson.status;
  await db
    .update(lessons)
    .set({ endedAt: Date.now(), status: "processing" })
    .where(and(eq(lessons.id, lesson.id), eq(lessons.status, "recording")));
  return "processing";
}

export type AudioUpload = { request: Request; size: number; durationMs: number; offsetMs: number };

/** Stores the lesson recording and marks the lesson ready. A new upload replaces the old one. */
export async function attachAudio(
  db: Db,
  bucket: R2Bucket,
  user: User,
  lessonId: string,
  upload: AudioUpload,
): Promise<LessonStatus> {
  const lesson = await ownLesson(db, user, lessonId);
  if (lesson.status === "recording") {
    throw conflict("Lesson session is still recording; finish capture before attaching audio");
  }
  const key = `lessons/${lesson.id}/${crypto.randomUUID()}`;
  await putAudio(bucket, key, upload.request, upload.size);
  await db
    .update(lessons)
    .set({
      audioKey: key,
      audioType: audioTypeOf(upload.request),
      audioDurationMs: upload.durationMs,
      audioOffsetMs: upload.offsetMs,
      endedAt: lesson.endedAt ?? Date.now(),
      status: "ready",
    })
    .where(eq(lessons.id, lesson.id));
  if (lesson.audioKey) await bucket.delete(lesson.audioKey);
  return "ready";
}

/**
 * The lesson recording for either person. A replaced recording keeps the same
 * URL, so the browser revalidates against the ETag instead of caching it.
 */
export async function serveLessonAudio(
  db: Db,
  bucket: R2Bucket,
  user: User,
  lessonId: string,
  request: Request,
) {
  const lesson = await ownLesson(db, user, lessonId);
  if (!lesson.audioKey) throw notFound("This lesson has no recording");
  return serveObject(bucket, lesson.audioKey, request, "private, no-cache");
}

/** Closes a lesson whose recording never arrived. A lesson with audio stays ready. */
export async function finishWithoutAudio(db: Db, user: User, lessonId: string): Promise<LessonStatus> {
  const lesson = await ownLesson(db, user, lessonId);
  if (lesson.status === "recording") {
    throw conflict("Lesson session is still recording; finish capture first");
  }
  if (lesson.status === "ready") return lesson.status;
  await db
    .update(lessons)
    .set({ endedAt: lesson.endedAt ?? Date.now(), status: "incomplete" })
    .where(eq(lessons.id, lesson.id));
  return "incomplete";
}

export type CaptionLine = {
  order: number;
  text: string;
  startMs: number;
  endMs: number;
  speakerLabel?: string;
};

/** The participant whose name is exactly the caption's speaker label, ignoring case. */
async function speakerMatcher(db: Db, lesson: Lesson): Promise<(label: string | undefined) => string | null> {
  const people = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, [lesson.tutorId, lesson.studentId]));
  return (label) => {
    const wanted = label?.trim().toLowerCase();
    if (!wanted) return null;
    return people.find((person) => person.name.trim().toLowerCase() === wanted)?.id ?? null;
  };
}

/** Stores finished caption lines. A line whose order is already stored is skipped, so the extension can resend. */
export async function appendLines(
  db: Db,
  user: User,
  lessonId: string,
  captions: CaptionLine[],
): Promise<{ inserted: number; skipped: number }> {
  const lesson = await ownLesson(db, user, lessonId);
  if (lesson.status !== "recording") {
    throw conflict(`Lesson session is no longer recording (status: ${lesson.status})`);
  }
  if (captions.length === 0) return { inserted: 0, skipped: 0 };
  const speakerOf = await speakerMatcher(db, lesson);
  // One row per statement: D1 caps a statement at 100 bound parameters.
  const results = await batch(
    db,
    captions.map((line) =>
      db
        .insert(lines)
        .values({
          id: crypto.randomUUID(),
          lessonId: lesson.id,
          speakerId: speakerOf(line.speakerLabel),
          speakerLabel: line.speakerLabel ?? null,
          text: line.text,
          startMs: line.startMs,
          endMs: line.endMs,
          ord: line.order,
        })
        .onConflictDoNothing(),
    ),
  );
  const inserted = results.reduce((sum, result) => sum + result.meta.changes, 0);
  return { inserted, skipped: captions.length - inserted };
}
