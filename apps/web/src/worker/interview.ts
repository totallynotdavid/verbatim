import { and, count, desc, eq, gte, lte, ne } from "drizzle-orm";
import {
  RUBRIC_DIMENSIONS,
  type Difficulty,
  type Question,
  type Rubric,
  type RubricEntry,
  type Topic,
} from "@verbatim/contract";
import { requireTutor, tutorLesson, type Lesson } from "./access";
import type { Db } from "./db/client";
import { lines, questions, segments } from "./db/schema";
import { notFound, Refused } from "./errors";
import type { User } from "./users";

const MAX_PROMPT_LENGTH = 2000;
const MAX_TAGS = 8;
const MAX_TAG_LENGTH = 32;
const MAX_RUBRIC_NOTE_LENGTH = 1000;

function normalizePrompt(prompt: string): string {
  const trimmed = prompt.trim();
  if (trimmed === "") throw new Refused("A question needs prompt text");
  if (trimmed.length > MAX_PROMPT_LENGTH) {
    throw new Refused(`A question cannot be longer than ${MAX_PROMPT_LENGTH} characters`);
  }
  return trimmed;
}

/** Tags compare without case, so they are stored lowercased and once each. */
function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const tag of tags) {
    const normalized = tag.trim().toLowerCase();
    if (normalized === "") continue;
    if (normalized.length > MAX_TAG_LENGTH) {
      throw new Refused(`A tag cannot be longer than ${MAX_TAG_LENGTH} characters`);
    }
    seen.add(normalized);
  }
  if (seen.size > MAX_TAGS) throw new Refused(`A question cannot have more than ${MAX_TAGS} tags`);
  return [...seen];
}

export type QuestionInput = { topic: Topic; difficulty: Difficulty; prompt: string; tags?: string[] };

/** The shared question bank, newest first, with how many segments cite each. */
export async function listQuestions(db: Db): Promise<Question[]> {
  const rows = await db
    .select({ question: questions, usageCount: db.$count(segments, eq(segments.questionId, questions.id)) })
    .from(questions)
    .orderBy(desc(questions.createdAt));
  return rows.map(({ question, usageCount }) => ({
    id: question.id,
    topic: question.topic,
    difficulty: question.difficulty,
    prompt: question.prompt,
    tags: question.tags,
    createdAt: question.createdAt,
    updatedAt: question.updatedAt,
    usageCount,
  }));
}

export async function createQuestion(db: Db, user: User, input: QuestionInput): Promise<{ id: string }> {
  requireTutor(user);
  const id = crypto.randomUUID();
  const now = Date.now();
  await db.insert(questions).values({
    id,
    topic: input.topic,
    difficulty: input.difficulty,
    prompt: normalizePrompt(input.prompt),
    tags: normalizeTags(input.tags ?? []),
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
  });
  return { id };
}

async function findQuestion(db: Db, questionId: string) {
  const question = await db.select().from(questions).where(eq(questions.id, questionId)).get();
  if (!question) throw notFound("Interview question not found");
  return question;
}

export async function updateQuestion(
  db: Db,
  user: User,
  questionId: string,
  patch: Partial<QuestionInput>,
): Promise<void> {
  requireTutor(user);
  const question = await findQuestion(db, questionId);
  const changes = {
    ...(patch.topic === undefined ? {} : { topic: patch.topic }),
    ...(patch.difficulty === undefined ? {} : { difficulty: patch.difficulty }),
    ...(patch.prompt === undefined ? {} : { prompt: normalizePrompt(patch.prompt) }),
    ...(patch.tags === undefined ? {} : { tags: normalizeTags(patch.tags) }),
  };
  if (Object.keys(changes).length === 0) return;
  await db
    .update(questions)
    .set({ ...changes, updatedAt: Date.now() })
    .where(eq(questions.id, question.id));
}

/** A question a lesson cites stays, so tagged segments keep their meaning. */
export async function removeQuestion(db: Db, user: User, questionId: string): Promise<void> {
  requireTutor(user);
  const question = await findQuestion(db, questionId);
  const used =
    (await db.select({ n: count() }).from(segments).where(eq(segments.questionId, question.id)).get())?.n ??
    0;
  if (used > 0) {
    throw new Refused(
      `This question is tagged on ${used} lesson ${used === 1 ? "segment" : "segments"}; untag those before deleting it`,
    );
  }
  await db.delete(questions).where(eq(questions.id, question.id));
}

async function rangeLine(db: Db, lessonId: string, lineId: string, which: "first" | "last") {
  const line = await db.select().from(lines).where(eq(lines.id, lineId)).get();
  if (!line) throw notFound(`The ${which} line of that range no longer exists`);
  if (line.lessonId !== lessonId)
    throw new Refused(`The ${which} line of that range belongs to a different lesson`);
  return line;
}

/** The two lines in transcript order, checked against every other segment: a line answers one question. */
async function freeRange(
  db: Db,
  lessonId: string,
  startLineId: string,
  endLineId: string,
  ignoreId?: string,
) {
  const first = await rangeLine(db, lessonId, startLineId, "first");
  const last = await rangeLine(db, lessonId, endLineId, "last");
  const [start, end] = first.ord <= last.ord ? [first, last] : [last, first];
  const clash = await db
    .select({ id: segments.id })
    .from(segments)
    .where(
      and(
        eq(segments.lessonId, lessonId),
        lte(segments.startOrd, end.ord),
        gte(segments.endOrd, start.ord),
        ignoreId ? ne(segments.id, ignoreId) : undefined,
      ),
    )
    .get();
  if (clash) throw new Refused("Those lines overlap a segment that is already tagged with a question");
  return { startLineId: start.id, endLineId: end.id, startOrd: start.ord, endOrd: end.ord };
}

export async function createSegment(
  db: Db,
  user: User,
  lessonId: string,
  input: { questionId: string; startLineId: string; endLineId: string },
): Promise<{ id: string }> {
  const lesson = await tutorLesson(db, user, lessonId);
  const question = await findQuestion(db, input.questionId);
  const range = await freeRange(db, lesson.id, input.startLineId, input.endLineId);
  const id = crypto.randomUUID();
  await db.insert(segments).values({
    id,
    lessonId: lesson.id,
    questionId: question.id,
    ...range,
    createdBy: user.id,
    createdAt: Date.now(),
  });
  return { id };
}

async function tutorSegment(db: Db, user: User, segmentId: string) {
  const segment = await db.select().from(segments).where(eq(segments.id, segmentId)).get();
  if (!segment) throw notFound("Interview segment not found");
  const lesson: Lesson = await tutorLesson(db, user, segment.lessonId);
  return { segment, lesson };
}

/** Retags a segment, moves its bounds, or both. */
export async function updateSegment(
  db: Db,
  user: User,
  segmentId: string,
  patch: { questionId?: string; startLineId?: string; endLineId?: string },
): Promise<void> {
  const { segment } = await tutorSegment(db, user, segmentId);
  if ((patch.startLineId === undefined) !== (patch.endLineId === undefined)) {
    throw new Refused("Moving a segment needs both its first and last line");
  }
  const changes = {
    ...(patch.questionId === undefined ? {} : { questionId: (await findQuestion(db, patch.questionId)).id }),
    ...(patch.startLineId === undefined || patch.endLineId === undefined
      ? {}
      : await freeRange(db, segment.lessonId, patch.startLineId, patch.endLineId, segment.id)),
  };
  if (Object.keys(changes).length === 0) return;
  await db.update(segments).set(changes).where(eq(segments.id, segment.id));
}

export async function removeSegment(db: Db, user: User, segmentId: string): Promise<void> {
  const { segment } = await tutorSegment(db, user, segmentId);
  await db.delete(segments).where(eq(segments.id, segment.id));
}

/** A blank note means the dimension was not assessed. */
function normalizeEntry(entry: RubricEntry | undefined): RubricEntry {
  const note = entry?.note?.trim() ?? "";
  if (note.length > MAX_RUBRIC_NOTE_LENGTH) {
    throw new Refused(`A rubric note cannot be longer than ${MAX_RUBRIC_NOTE_LENGTH} characters`);
  }
  return { ...(entry?.rating ? { rating: entry.rating } : {}), ...(note ? { note } : {}) };
}

/** Replaces every dimension, so cleared feedback goes away. */
export async function saveRubric(
  db: Db,
  user: User,
  segmentId: string,
  input: Partial<Rubric>,
): Promise<void> {
  const { segment } = await tutorSegment(db, user, segmentId);
  const rubric = Object.fromEntries(
    RUBRIC_DIMENSIONS.map((dimension) => [dimension, normalizeEntry(input[dimension])]),
  ) as Rubric;
  if (RUBRIC_DIMENSIONS.every((dimension) => !rubric[dimension].rating && !rubric[dimension].note)) {
    throw new Refused("Give at least one dimension a rating or a note, or remove the feedback");
  }
  await db
    .update(segments)
    .set({ rubric, rubricAuthorId: segment.rubricAuthorId ?? user.id, rubricUpdatedAt: Date.now() })
    .where(eq(segments.id, segment.id));
}

/** Removes the feedback and keeps the tagged segment. */
export async function removeRubric(db: Db, user: User, segmentId: string): Promise<void> {
  const { segment } = await tutorSegment(db, user, segmentId);
  await db
    .update(segments)
    .set({ rubric: null, rubricAuthorId: null, rubricUpdatedAt: null })
    .where(eq(segments.id, segment.id));
}
