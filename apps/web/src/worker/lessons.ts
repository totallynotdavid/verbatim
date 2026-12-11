import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import {
  MAX_TITLE_LENGTH,
  type CaptionLine,
  type LessonStatus,
  type LessonSummary,
} from "@verbatim/contract";
import { ownLesson, type Lesson } from "./access";
import { agendaOrder } from "./agenda";
import { batch, type Db } from "./db/client";
import { agendaItems, annotations, lessons, lines, users } from "./db/schema";
import { conflict, notFound, Refused } from "./errors";
import { practiceAudioKeys } from "./practice";
import { forgetRunWords } from "./scoring";
import { audioTypeOf, putAudio, serveObject } from "./storage";

/** About an hour of compressed speech. */
export const MAX_LESSON_BYTES = 100_000_000;
import { findUser, type User } from "./users";

async function pairOf(db: Db, user: User): Promise<{ tutor: User; student: User }> {
  if (!user.partnerId) throw new Refused("Not paired with a tutor/student yet");
  const partner = await findUser(db, user.partnerId);
  if (!partner) throw new Refused("Paired user no longer exists");
  if (!user.role || !partner.role) throw new Refused("Both users must have a role set");
  if (user.role === partner.role) throw new Refused("A lesson session needs one tutor and one student");
  return user.role === "tutor" ? { tutor: user, student: partner } : { tutor: partner, student: user };
}

/**
 * Starts a recording with the pair's current consent, which the lesson keeps.
 * The pair's oldest planned lesson becomes the recording, so its agenda carries over.
 */
export async function startLesson(db: Db, user: User): Promise<{ id: string }> {
  const { tutor, student } = await pairOf(db, user);
  if (!tutor.standingConsent || !student.standingConsent) {
    throw new Refused(
      "Both tutor and student must have standing consent to recording before a session can start",
    );
  }
  const started = {
    startedAt: Date.now(),
    status: "recording",
    consentTutor: true,
    consentStudent: true,
  } as const;
  const planned = await db
    .select({ id: lessons.id })
    .from(lessons)
    .where(
      and(eq(lessons.tutorId, tutor.id), eq(lessons.studentId, student.id), eq(lessons.status, "planned")),
    )
    .orderBy(asc(lessons.startedAt))
    .limit(1)
    .get();
  if (planned) {
    // Conditional, so two calls racing for one plan cannot both take it.
    const taken = await db
      .update(lessons)
      .set(started)
      .where(and(eq(lessons.id, planned.id), eq(lessons.status, "planned")))
      .returning({ id: lessons.id });
    if (taken.length === 1) return { id: planned.id };
  }
  const id = crypto.randomUUID();
  await db.insert(lessons).values({ id, tutorId: tutor.id, studentId: student.id, ...started });
  return { id };
}

/** A lesson the pair prepares before the call. Recording consent is checked when it starts. */
export async function planLesson(db: Db, user: User, title: string | null): Promise<{ id: string }> {
  const { tutor, student } = await pairOf(db, user);
  const id = crypto.randomUUID();
  await db.insert(lessons).values({
    id,
    tutorId: tutor.id,
    studentId: student.id,
    title: normalizeTitle(title),
    startedAt: Date.now(),
    status: "planned",
    consentTutor: false,
    consentStudent: false,
  });
  return { id };
}

function normalizeTitle(title: string | null | undefined): string | null {
  const trimmed = title?.trim() ?? "";
  if (trimmed === "") return null;
  if (trimmed.length > MAX_TITLE_LENGTH) {
    throw new Refused(`A lesson title cannot be longer than ${MAX_TITLE_LENGTH} characters`);
  }
  return trimmed;
}

/** Either person names a lesson; a blank title clears it. */
export async function renameLesson(
  db: Db,
  user: User,
  lessonId: string,
  title: string | null,
): Promise<void> {
  const lesson = await ownLesson(db, user, lessonId);
  await db
    .update(lessons)
    .set({ title: normalizeTitle(title) })
    .where(eq(lessons.id, lesson.id));
}

/**
 * Drops a plan that will not happen, with the practice takes on its agenda.
 * A recorded lesson is never deleted here.
 */
export async function removePlannedLesson(
  db: Db,
  bucket: R2Bucket,
  user: User,
  lessonId: string,
): Promise<void> {
  const lesson = await ownLesson(db, user, lessonId);
  if (lesson.status !== "planned") throw conflict("Only a planned lesson can be deleted");
  const keys = await practiceAudioKeys(
    db,
    db.select({ id: agendaItems.id }).from(agendaItems).where(eq(agendaItems.lessonId, lesson.id)),
  );
  await db.delete(lessons).where(and(eq(lessons.id, lesson.id), eq(lessons.status, "planned")));
  if (keys.length > 0) await bucket.delete(keys);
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
  const agendas = new Map<string, string[]>();
  if (rows.length > 0) {
    const items = await db
      .select({ lessonId: agendaItems.lessonId, text: agendaItems.text })
      .from(agendaItems)
      .innerJoin(lessons, eq(lessons.id, agendaItems.lessonId))
      .where(or(eq(lessons.tutorId, user.id), eq(lessons.studentId, user.id)))
      .orderBy(agendaOrder);
    for (const item of items) agendas.set(item.lessonId, [...(agendas.get(item.lessonId) ?? []), item.text]);
  }
  return rows.map(({ lesson, annotationCount }) => {
    const isTutor = lesson.tutorId === user.id;
    return {
      id: lesson.id,
      title: lesson.title,
      agenda: agendas.get(lesson.id) ?? [],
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
  if (lesson.status === "planned") throw conflict("This lesson has not started yet");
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
  if (lesson.audioKey) {
    await bucket.delete(lesson.audioKey);
    // Their timings belong to the old recording.
    await forgetRunWords(db, bucket, lesson.id);
  }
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
  if (lesson.status === "planned") throw conflict("This lesson has not started yet");
  if (lesson.status === "ready") return lesson.status;
  await db
    .update(lessons)
    .set({ endedAt: lesson.endedAt ?? Date.now(), status: "incomplete" })
    .where(eq(lessons.id, lesson.id));
  return "incomplete";
}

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
