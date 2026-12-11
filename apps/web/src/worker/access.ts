import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { cards, lessons } from "./db/schema";
import { forbidden, notFound } from "./errors";
import type { User } from "./users";

export type Lesson = typeof lessons.$inferSelect;

export const isMember = (lesson: Lesson, userId: string) =>
  lesson.tutorId === userId || lesson.studentId === userId;

/**
 * A lesson the user takes part in, for reading it, for finishing its capture,
 * and for the student's own study on it.
 */
export async function ownLesson(db: Db, user: User, lessonId: string): Promise<Lesson> {
  const lesson = await db.select().from(lessons).where(eq(lessons.id, lessonId)).get();
  if (!lesson) throw notFound("Lesson session not found");
  if (!isMember(lesson, user.id)) throw forbidden("That lesson session belongs to someone else");
  return lesson;
}

/** The lesson belongs to the pair the user is in now, not to a partnership that ended. */
export const isLive = (lesson: Lesson, user: User) =>
  user.partnerId !== null && (lesson.tutorId === user.partnerId || lesson.studentId === user.partnerId);

/**
 * A lesson the user may edit: one of the current pair's. A lesson from a past
 * partnership stays readable, and frozen so neither side rewrites the other's record.
 */
export async function liveLesson(db: Db, user: User, lessonId: string): Promise<Lesson> {
  const lesson = await ownLesson(db, user, lessonId);
  if (!isLive(lesson, user)) throw forbidden("This lesson is from a past partnership and is read-only");
  return lesson;
}

/** A lesson the user teaches, in the current pair. */
export async function tutorLesson(db: Db, user: User, lessonId: string): Promise<Lesson> {
  const lesson = await liveLesson(db, user, lessonId);
  if (lesson.tutorId !== user.id) throw forbidden("Only the tutor of this lesson can do that");
  return lesson;
}

/** For content that belongs to no lesson, such as the question bank. */
export function requireTutor(user: User): void {
  if (user.role !== "tutor") throw forbidden("Only the tutor can do that");
}

export type Card = typeof cards.$inferSelect;

/** A review card, checked through its lesson. */
export async function ownCard(db: Db, user: User, cardId: string): Promise<{ card: Card; lesson: Lesson }> {
  const card = await db.select().from(cards).where(eq(cards.id, cardId)).get();
  if (!card) throw notFound("Review card not found");
  return { card, lesson: await ownLesson(db, user, card.lessonId) };
}
