import { count, eq } from "drizzle-orm";
import { RETRY_TYPES, takesRetry, type ScoredWord } from "@verbatim/contract";
import { ownCard, type Card } from "./access";
import type { Db } from "./db/client";
import { annotations, cards, lines, retries, retryScores } from "./db/schema";
import { forbidden, notFound, reason, Refused } from "./errors";
import type { Job } from "./jobs";
import { audioTypeOf, putAudio, serveObject } from "./storage";
import type { User } from "./users";

const MAX_RETRY_MS = 120_000;
/** Keeps a card's history short enough to compare at a glance. */
const MAX_RETRIES_PER_CARD = 20;
export const MAX_RETRY_BYTES = 10_000_000;
/** Longest phrase sent to OpenPronounce for one take. */
export const MAX_EXPECTED_TEXT_LENGTH = 600;
/** Word errors kept on a score. */
const MAX_SCORED_WORDS = 12;

async function retryableNote(db: Db, card: Card) {
  const annotation = await db.select().from(annotations).where(eq(annotations.id, card.annotationId)).get();
  if (!annotation) throw notFound("That card's note no longer exists");
  if (!takesRetry(annotation)) {
    throw new Refused(
      `A retry recording only applies to ${RETRY_TYPES.join(" and ")} notes or notes with a correction, not ${annotation.type}`,
    );
  }
  return annotation;
}

/** Every check runs before the upload is read, so a refused take costs no bytes. */
export async function checkRetry(db: Db, user: User, cardId: string, durationMs: number): Promise<Card> {
  const { card } = await ownCard(db, user, cardId);
  await retryableNote(db, card);
  if (!Number.isFinite(durationMs) || durationMs <= 0)
    throw new Refused("A retry recording needs a positive duration");
  if (durationMs > MAX_RETRY_MS) {
    throw new Refused(`A retry recording cannot be longer than ${MAX_RETRY_MS / 1000} seconds`);
  }
  const existing = await db.select({ n: count() }).from(retries).where(eq(retries.cardId, card.id)).get();
  if ((existing?.n ?? 0) >= MAX_RETRIES_PER_CARD) {
    throw new Refused(
      `This card already has ${MAX_RETRIES_PER_CARD} retries. Delete one before recording another.`,
    );
  }
  return card;
}

/** Stores a checked take and queues its scoring. */
export async function saveRetry(
  env: Env,
  db: Db,
  user: User,
  card: Card,
  upload: { request: Request; size: number; durationMs: number },
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  const key = `retries/${id}`;
  await putAudio(env.AUDIO, key, upload.request, upload.size);
  await db.insert(retries).values({
    id,
    cardId: card.id,
    audioKey: key,
    audioType: audioTypeOf(upload.request),
    recordedBy: user.id,
    durationMs: Math.round(upload.durationMs),
    createdAt: Date.now(),
  });
  if (env.OPENPRONOUNCE_URL) await env.JOBS.send({ kind: "score-retry", retryId: id } satisfies Job);
  return { id };
}

async function findRetry(db: Db, retryId: string) {
  const retry = await db.select().from(retries).where(eq(retries.id, retryId)).get();
  if (!retry) throw notFound("Retry recording not found");
  return retry;
}

/** Both people hear a take; only the speaker deletes it. */
export async function removeRetry(db: Db, bucket: R2Bucket, user: User, retryId: string): Promise<void> {
  const retry = await findRetry(db, retryId);
  await ownCard(db, user, retry.cardId);
  if (retry.recordedBy !== user.id) throw forbidden("That retry was recorded by someone else");
  await db.delete(retries).where(eq(retries.id, retry.id));
  await bucket.delete(retry.audioKey);
}

export async function serveRetry(db: Db, bucket: R2Bucket, user: User, retryId: string, request: Request) {
  const retry = await findRetry(db, retryId);
  await ownCard(db, user, retry.cardId);
  return serveObject(bucket, retry.audioKey, request, "private, max-age=3600");
}

/** The phrase a take should contain: the marked words, else the whole line. */
export function expectedTextFor(
  lineText: string,
  charStart: number | null,
  charEnd: number | null,
): string | null {
  const raw = charStart === null || charEnd === null ? lineText : lineText.slice(charStart, charEnd);
  const text = raw.trim();
  if (text === "" || text.length > MAX_EXPECTED_TEXT_LENGTH) return null;
  return text;
}

/** Word errors from an OpenPronounce reply, most confident first. */
export function scoredWords(payload: unknown): ScoredWord[] {
  const errors = (payload as { differences?: { errors?: unknown } } | null)?.differences?.errors;
  if (!Array.isArray(errors)) return [];
  return errors
    .flatMap((entry: Record<string, unknown>) =>
      typeof entry?.word === "string"
        ? [
            {
              word: entry.word,
              expected: typeof entry.expected === "string" ? entry.expected : "",
              heard: typeof entry.actual === "string" ? entry.actual : "",
              // The phone recognizer may omit confidence.
              confidence: typeof entry.confidence === "number" ? entry.confidence : 1,
            },
          ]
        : [],
    )
    .toSorted((a, b) => b.confidence - a.confidence)
    .slice(0, MAX_SCORED_WORDS);
}

/** OpenPronounce is starting or overloaded; the same take can be sent again later. */
export class Unavailable extends Error {}

async function askOpenPronounce(env: Env, base: string, audio: R2ObjectBody, expectedText: string) {
  const form = new FormData();
  // The extension records WebM; the name tells ffmpeg the container.
  form.append(
    "file",
    new Blob([await audio.arrayBuffer()], { type: audio.httpMetadata?.contentType }),
    "retry.webm",
  );
  form.append("expected_text", expectedText);
  form.append("lang", "en");
  const headers: Record<string, string> =
    // OpenPronounce has no auth of its own; Modal's proxy auth guards it.
    env.OPENPRONOUNCE_KEY && env.OPENPRONOUNCE_SECRET
      ? { "Modal-Key": env.OPENPRONOUNCE_KEY, "Modal-Secret": env.OPENPRONOUNCE_SECRET }
      : {};
  const response = await fetch(`${base.replace(/\/+$/, "")}/pronunciation`, {
    method: "POST",
    body: form,
    headers,
  }).catch(() => {
    throw new Unavailable("Could not reach OpenPronounce");
  });
  if (response.status === 503) throw new Unavailable("OpenPronounce answered 503");
  if (!response.ok) {
    throw new Error(`OpenPronounce answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  return (await response.json()) as unknown;
}

/**
 * Scores one take. Throws Unavailable while OpenPronounce cannot take it and
 * attempts remain; any other failure is saved on the score.
 */
export async function scoreRetry(env: Env, db: Db, retryId: string, lastAttempt: boolean): Promise<void> {
  const base = env.OPENPRONOUNCE_URL;
  if (!base) return;
  const target = await db
    .select({ retry: retries, line: lines, annotation: annotations, existing: retryScores.status })
    .from(retries)
    .innerJoin(cards, eq(cards.id, retries.cardId))
    .innerJoin(annotations, eq(annotations.id, cards.annotationId))
    .innerJoin(lines, eq(lines.id, annotations.lineId))
    .leftJoin(retryScores, eq(retryScores.retryId, retries.id))
    .where(eq(retries.id, retryId))
    .get();
  // Deleted before its turn, or already scored by an earlier delivery.
  if (!target || (target.existing !== null && target.existing !== "scoring")) return;
  const expectedText =
    target.annotation.correction ??
    expectedTextFor(target.line.text, target.annotation.charStart, target.annotation.charEnd);
  if (expectedText === null) return;
  if (target.existing === null) {
    await db
      .insert(retryScores)
      .values({ retryId, expectedText, status: "scoring", createdAt: Date.now() })
      .onConflictDoNothing();
  }

  const finish = (fields: Partial<typeof retryScores.$inferInsert>) =>
    db
      .update(retryScores)
      .set({ ...fields, completedAt: Date.now() })
      .where(eq(retryScores.retryId, retryId));
  try {
    const audio = await env.AUDIO.get(target.retry.audioKey);
    if (!audio) throw new Error("That take is no longer stored");
    const payload = await askOpenPronounce(env, base, audio, expectedText);
    const detail = (payload ?? {}) as Record<string, unknown>;
    await finish({
      status: "complete",
      score: typeof detail.score === "number" ? detail.score : null,
      transcript: typeof detail.transcribe === "string" ? detail.transcribe : null,
      words: scoredWords(payload),
    });
  } catch (cause) {
    if (cause instanceof Unavailable && !lastAttempt) throw cause;
    await finish({ status: "failed", error: reason(cause, "That take could not be scored") });
  }
}
