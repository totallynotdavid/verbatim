import { asc, eq, inArray, type SQLWrapper } from "drizzle-orm";
import {
  MAX_PRACTICE_MS,
  MAX_SCORED_TEXT_LENGTH,
  readingParts,
  type PracticeTakeView,
} from "@verbatim/contract";
import { ownLesson } from "./access";
import type { Db } from "./db/client";
import { agendaItems, practiceTakes } from "./db/schema";
import { forbidden, notFound, Refused } from "./errors";
import type { Job } from "./jobs";
import { readPronunciation } from "./pronounce";
import { audioTypeOf, putAudio, serveObject } from "./storage";
import type { User } from "./users";

export const MAX_PRACTICE_BYTES = 10_000_000;
/** Enough for several tries at every part of a long reading. */
const MAX_TAKES_PER_ITEM = 50;

type AgendaItem = typeof agendaItems.$inferSelect;
export type PracticeTarget = { item: AgendaItem; expectedText: string | null };

const practiceAudioUrl = (takeId: string) => `/api/practice/${takeId}/audio`;

/** Every check runs before the upload is read, so a refused take costs no bytes. */
export async function checkPractice(
  db: Db,
  user: User,
  itemId: string,
  durationMs: number,
  part: number | undefined,
): Promise<PracticeTarget> {
  const item = await db.select().from(agendaItems).where(eq(agendaItems.id, itemId)).get();
  if (!item) throw notFound("Agenda item not found");
  await ownLesson(db, user, item.lessonId);
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Refused("A practice take needs a positive duration");
  }
  if (durationMs > MAX_PRACTICE_MS) {
    throw new Refused(`A practice take cannot be longer than ${MAX_PRACTICE_MS / 60_000} minutes`);
  }
  let expectedText: string | null = null;
  if (item.kind === "reading") {
    const parts = readingParts(item.body ?? "");
    if (part === undefined || !Number.isInteger(part) || part < 0 || part >= parts.length) {
      throw new Refused(`A take on a reading names one of its ${parts.length} parts`);
    }
    expectedText = parts[part]!;
  } else if (part !== undefined) {
    throw new Refused("A topic has no parts");
  }
  const existing = await db.$count(practiceTakes, eq(practiceTakes.agendaItemId, item.id));
  if (existing >= MAX_TAKES_PER_ITEM) {
    throw new Refused(
      `This item already has ${MAX_TAKES_PER_ITEM} takes. Delete one before recording another.`,
    );
  }
  return { item, expectedText };
}

/** Stores a checked take and queues its scoring when it reads a part short enough to score. */
export async function savePractice(
  env: Env,
  db: Db,
  user: User,
  target: PracticeTarget,
  upload: { request: Request; size: number; durationMs: number },
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  const key = `practice/${id}`;
  const scored =
    Boolean(env.OPENPRONOUNCE_URL) &&
    target.expectedText !== null &&
    target.expectedText.length <= MAX_SCORED_TEXT_LENGTH;
  await putAudio(env.AUDIO, key, upload.request, upload.size);
  await db.insert(practiceTakes).values({
    id,
    agendaItemId: target.item.id,
    expectedText: target.expectedText,
    audioKey: key,
    audioType: audioTypeOf(upload.request),
    recordedBy: user.id,
    durationMs: Math.round(upload.durationMs),
    createdAt: Date.now(),
    scoreStatus: scored ? "scoring" : null,
  });
  if (scored) await env.JOBS.send({ kind: "score-practice", takeId: id } satisfies Job);
  return { id };
}

async function memberTake(db: Db, user: User, takeId: string) {
  const row = await db
    .select({ take: practiceTakes, lessonId: agendaItems.lessonId })
    .from(practiceTakes)
    .innerJoin(agendaItems, eq(agendaItems.id, practiceTakes.agendaItemId))
    .where(eq(practiceTakes.id, takeId))
    .get();
  if (!row) throw notFound("Practice take not found");
  await ownLesson(db, user, row.lessonId);
  return row.take;
}

export async function servePractice(db: Db, bucket: R2Bucket, user: User, takeId: string, request: Request) {
  const take = await memberTake(db, user, takeId);
  return serveObject(bucket, take.audioKey, request, "private, max-age=86400, immutable");
}

/** Both people hear a take; only the speaker deletes it. */
export async function removePractice(db: Db, bucket: R2Bucket, user: User, takeId: string): Promise<void> {
  const take = await memberTake(db, user, takeId);
  if (take.recordedBy !== user.id) throw forbidden("That take was recorded by someone else");
  await db.delete(practiceTakes).where(eq(practiceTakes.id, take.id));
  await bucket.delete(take.audioKey);
}

/** The audio keys of the takes on the given agenda items, for deleting with them. */
export async function practiceAudioKeys(db: Db, itemIds: SQLWrapper | string[]): Promise<string[]> {
  const rows = await db
    .select({ key: practiceTakes.audioKey })
    .from(practiceTakes)
    .where(inArray(practiceTakes.agendaItemId, itemIds));
  return rows.map((row) => row.key);
}

/** The takes on the given agenda items, oldest first, by item. */
export async function takesFor(db: Db, itemIds: string[]): Promise<Map<string, PracticeTakeView[]>> {
  const byItem = new Map<string, PracticeTakeView[]>();
  if (itemIds.length === 0) return byItem;
  const rows = await db
    .select()
    .from(practiceTakes)
    .where(inArray(practiceTakes.agendaItemId, itemIds))
    .orderBy(asc(practiceTakes.createdAt));
  for (const take of rows) {
    const view: PracticeTakeView = {
      id: take.id,
      url: practiceAudioUrl(take.id),
      expectedText: take.expectedText,
      durationMs: take.durationMs,
      recordedBy: take.recordedBy,
      createdAt: take.createdAt,
      score:
        take.scoreStatus === null || take.expectedText === null
          ? null
          : {
              status: take.scoreStatus,
              expectedText: take.expectedText,
              score: take.score,
              transcript: take.transcript,
              words: take.words ?? [],
              error: take.error,
            },
    };
    byItem.set(take.agendaItemId, [...(byItem.get(take.agendaItemId) ?? []), view]);
  }
  return byItem;
}

/**
 * Scores one take against the part it reads. Throws Unavailable while
 * OpenPronounce cannot take it and attempts remain.
 */
export async function scorePractice(env: Env, db: Db, takeId: string, lastAttempt: boolean): Promise<void> {
  const base = env.OPENPRONOUNCE_URL;
  if (!base) return;
  const take = await db.select().from(practiceTakes).where(eq(practiceTakes.id, takeId)).get();
  // Deleted before its turn, or already scored by an earlier delivery.
  if (!take || take.scoreStatus !== "scoring" || take.expectedText === null) return;
  const { status, ...fields } = await readPronunciation(
    env,
    base,
    take.audioKey,
    take.expectedText,
    lastAttempt,
  );
  await db
    .update(practiceTakes)
    .set({ ...fields, scoreStatus: status, scoredAt: Date.now() })
    .where(eq(practiceTakes.id, takeId));
}
