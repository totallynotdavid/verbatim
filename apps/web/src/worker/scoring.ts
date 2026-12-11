import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { UNCLEAR_WORD_SCORE, type AnnotationType, type HeardWord, type RunStatus } from "@verbatim/contract";
import { ownLesson, tutorLesson } from "./access";
import { insertAnnotation, lessonLine, normalizeNote, normalizeRange } from "./annotations";
import { safeEqualText, sign } from "./crypto";
import { batch, type Db } from "./db/client";
import { annotations, lessons, lines, runs, suggestions } from "./db/schema";
import { conflict, notFound, reason, Refused } from "./errors";
import type { Job } from "./jobs";
import { serveObject } from "./storage";
import type { User } from "./users";

/**
 * WhisperX on Replicate reads a lesson recording and returns per-word
 * alignment scores. Words the student said that aligned badly become
 * suggestions a tutor confirms or dismisses; nothing reaches the student
 * unconfirmed.
 */

export const SCORING_CALLBACK_PATH = "/scoring/whisperx";
export const SCORING_AUDIO_PATH = "/scoring/audio";

/** Pinned WhisperX version. Recheck its output shape when updating it. */
const WHISPERX_VERSION = "655845d6190ef70573c669245f245892cd039df4b880a1e3a65852c09252f5cc";
const REPLICATE_PREDICTIONS_URL = "https://api.replicate.com/v1/predictions";
/** Replicate's own timeout, which bounds spend on a stalled prediction. */
const REPLICATE_CANCEL_AFTER = "15m";
/** A run whose webhook has not arrived by then is failed. */
export const RUN_TIMEOUT_MS = 30 * 60_000;

/** WhisperX alignment threshold for tutor review, not a pronunciation grade. */
const LOW_CONFIDENCE = UNCLEAR_WORD_SCORE;
/** Short words align too noisily to review. */
const MIN_WORD_LENGTH = 2;
/** A run proposes at most this many words, lowest confidence first. */
const MAX_SUGGESTIONS_PER_RUN = 40;
/** How far a word's timestamp may fall outside a caption line and still belong to it. */
const LINE_MATCH_TOLERANCE_MS = 1_500;

const ACTIVE: RunStatus[] = ["queued", "transcribing", "scoring"];
const isRunActive = (status: RunStatus) => ACTIVE.includes(status);

type Run = typeof runs.$inferSelect;

/** A per-run token. The purpose keeps an audio token from authorizing a callback. */
const runToken = (purpose: "audio" | "callback", runId: string, secret: string) =>
  sign(secret, `${purpose}:${runId}`);

// --- WhisperX output -------------------------------------------------------

type AlignedWord = { word?: unknown; start?: unknown; end?: unknown; score?: unknown };
type AlignedSegment = { words?: unknown };
type LineBounds = { id: string; text: string; startMs: number; endMs: number; speakerId: string | null };
type Draft = { lineId: string; word: string; confidence: number; charStart?: number; charEnd?: number };

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Strips punctuation attached to a worker word. */
const bareWord = (raw: string) => raw.replace(/^[^\p{L}\p{N}']+/u, "").replace(/[^\p{L}\p{N}']+$/u, "");

const escapeForRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * An unused occurrence of a worker word in caption text. Captions and the
 * worker transcript can differ, so a miss leaves the suggestion line-level.
 */
function locateWord(
  text: string,
  word: string,
  taken: readonly { start: number; end: number }[],
): { start: number; end: number } | null {
  const needle = bareWord(word);
  if (needle === "") return null;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeForRegExp(needle)}(?![\\p{L}\\p{N}])`, "giu");
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    const end = start + match[0].length;
    if (!taken.some((range) => range.start < end && range.end > start)) return { start, end };
  }
  return null;
}

/**
 * The caption line nearest a worker timestamp. Time is more reliable than
 * text; a word too far from any line is dropped rather than assigned across a
 * speaker turn.
 */
function lineAt(candidates: readonly LineBounds[], lessonMs: number): LineBounds | null {
  let best: LineBounds | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const line of candidates) {
    const distance =
      lessonMs < line.startMs ? line.startMs - lessonMs : lessonMs > line.endMs ? lessonMs - line.endMs : 0;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = line;
    }
  }
  return bestDistance <= LINE_MATCH_TOLERANCE_MS ? best : null;
}

/** The words of a WhisperX payload worth proposing to the tutor. */
export function flagWords(input: {
  segments: readonly AlignedSegment[];
  lines: readonly LineBounds[];
  /** From the lesson start to the first audio sample. */
  audioOffsetMs: number;
  studentId: string;
}): { drafts: Draft[]; wordsRead: number } {
  let wordsRead = 0;
  const candidates: { line: LineBounds; word: string; confidence: number }[] = [];
  for (const segment of input.segments) {
    if (!Array.isArray(segment.words)) continue;
    for (const raw of segment.words as AlignedWord[]) {
      if (typeof raw.word !== "string") continue;
      wordsRead++;
      // An unplaced word is no evidence, not bad evidence.
      if (!isFiniteNumber(raw.start) || !isFiniteNumber(raw.score)) continue;
      const word = bareWord(raw.word);
      if (word.length < MIN_WORD_LENGTH || raw.score >= LOW_CONFIDENCE) continue;
      const line = lineAt(input.lines, raw.start * 1000 + input.audioOffsetMs);
      if (line === null || line.speakerId !== input.studentId) continue;
      candidates.push({ line, word, confidence: raw.score });
    }
  }

  candidates.sort((a, b) => a.confidence - b.confidence);
  const drafts: Draft[] = [];
  const takenByLine = new Map<string, { start: number; end: number }[]>();
  for (const candidate of candidates.slice(0, MAX_SUGGESTIONS_PER_RUN)) {
    const taken = takenByLine.get(candidate.line.id) ?? [];
    const range = locateWord(candidate.line.text, candidate.word, taken);
    if (range !== null) {
      taken.push(range);
      takenByLine.set(candidate.line.id, taken);
    }
    drafts.push({
      lineId: candidate.line.id,
      word: candidate.word,
      confidence: candidate.confidence,
      ...(range === null ? {} : { charStart: range.start, charEnd: range.end }),
    });
  }
  return { drafts, wordsRead };
}

/**
 * Every word of a WhisperX payload on the lesson clock. A word WhisperX could
 * not place takes the previous word's end and no score.
 */
export function heardWords(segments: readonly AlignedSegment[], audioOffsetMs: number): HeardWord[] {
  const heard: HeardWord[] = [];
  let lastMs = audioOffsetMs;
  for (const segment of segments) {
    if (!Array.isArray(segment.words)) continue;
    for (const raw of segment.words as AlignedWord[]) {
      if (typeof raw.word !== "string" || raw.word.trim() === "") continue;
      const start = isFiniteNumber(raw.start) ? raw.start : null;
      const startMs = start === null ? lastMs : Math.round(start * 1000) + audioOffsetMs;
      const endMs =
        start !== null && isFiniteNumber(raw.end) ? Math.round(raw.end * 1000) + audioOffsetMs : startMs;
      heard.push({
        word: raw.word.trim(),
        startMs,
        endMs: Math.max(startMs, endMs),
        score: start !== null && isFiniteNumber(raw.score) ? raw.score : null,
      });
      lastMs = Math.max(startMs, endMs);
    }
  }
  return heard;
}

/** The tutor-editable note stored with a suggestion. */
function suggestionNote(word: string, confidence: number, anchored: boolean): string {
  const percent = Math.round(confidence * 100);
  return anchored
    ? `“${word}” did not come through clearly. Listen back and say what needs work. (Automated flag, model confidence ${percent}%.)`
    : `The recording was unclear around “${word}”. Listen to this line and say what needs work. (Automated flag, model confidence ${percent}%.)`;
}

// --- Runs ------------------------------------------------------------------

/**
 * Moves an active run to a new status. A run that already ended stays as it
 * is, so late callbacks and expiry jobs change nothing. Returns whether the
 * run moved.
 */
async function moveRun(
  db: Db,
  runId: string,
  from: RunStatus[],
  fields: Partial<typeof runs.$inferInsert> & { status: RunStatus },
): Promise<boolean> {
  const moved = await db
    .update(runs)
    .set({ ...fields, ...(isRunActive(fields.status) ? {} : { completedAt: Date.now() }) })
    .where(and(eq(runs.id, runId), inArray(runs.status, from)))
    .returning({ id: runs.id });
  return moved.length > 0;
}

const failRun = (db: Db, runId: string, error: string) =>
  moveRun(db, runId, ACTIVE, { status: "failed", error });

/** Starts an analysis of a finished lesson recording. */
export async function startRun(
  env: Env,
  db: Db,
  user: User,
  lessonId: string,
  origin: string,
): Promise<{ id: string }> {
  const lesson = await tutorLesson(db, user, lessonId);
  if (lesson.status !== "ready") throw new Refused("Only a finished lesson can be analysed");
  if (lesson.audioKey === null) throw new Refused("This lesson has no recording to analyse");
  const active = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.lessonId, lesson.id), inArray(runs.status, ACTIVE)))
    .get();
  if (active) throw conflict("An analysis of this lesson is already running");

  const id = crypto.randomUUID();
  await db
    .insert(runs)
    .values({ id, lessonId: lesson.id, requestedBy: user.id, requestedAt: Date.now(), status: "queued" });
  await env.JOBS.sendBatch([
    { body: { kind: "submit-run", runId: id, origin } satisfies Job },
    { body: { kind: "expire-run", runId: id } satisfies Job, delaySeconds: RUN_TIMEOUT_MS / 1000 },
  ]);
  return { id };
}

async function tutorRun(db: Db, user: User, runId: string): Promise<Run> {
  const run = await db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) throw notFound("Analysis run not found");
  await tutorLesson(db, user, run.lessonId);
  return run;
}

/** Gives up on a run, and stops paying for it if Replicate already has it. */
export async function cancelRun(env: Env, db: Db, user: User, runId: string): Promise<RunStatus> {
  const run = await tutorRun(db, user, runId);
  if (!isRunActive(run.status)) return run.status;
  await failRun(db, run.id, "Canceled");
  if (run.predictionId !== null) {
    await env.JOBS.send({ kind: "cancel-prediction", predictionId: run.predictionId } satisfies Job);
  }
  return "failed";
}

/** Hands the recording to Replicate through a run-scoped URL. */
export async function submitRun(env: Env, db: Db, runId: string, origin: string): Promise<void> {
  const run = await db.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).get();
  if (run?.status !== "queued") return;

  const token = env.REPLICATE_API_TOKEN;
  const secret = env.SCORING_CALLBACK_SECRET;
  if (!token) return void (await failRun(db, runId, "REPLICATE_API_TOKEN is not set on this deployment"));
  if (!secret)
    return void (await failRun(db, runId, "SCORING_CALLBACK_SECRET is not set on this deployment"));

  const [audioToken, callbackToken] = await Promise.all([
    runToken("audio", runId, secret),
    runToken("callback", runId, secret),
  ]);
  const audioUrl = `${origin}${SCORING_AUDIO_PATH}?run=${runId}&token=${audioToken}`;
  const webhook = `${origin}${SCORING_CALLBACK_PATH}?run=${runId}&token=${callbackToken}`;

  // Claimed before the call, because Replicate may fetch the audio at once.
  if (!(await moveRun(db, runId, ["queued"], { status: "transcribing" }))) return;

  let response: Response;
  try {
    response = await fetch(REPLICATE_PREDICTIONS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Cancel-After": REPLICATE_CANCEL_AFTER,
      },
      body: JSON.stringify({
        version: WHISPERX_VERSION,
        input: {
          audio_file: audioUrl,
          language: "en",
          // Word-level scores need alignment.
          align_output: true,
          // Meet captions already name the two speakers.
          diarization: false,
        },
        webhook,
        webhook_events_filter: ["completed"],
      }),
    });
  } catch (cause) {
    await failRun(db, runId, reason(cause, "Could not reach Replicate"));
    return;
  }

  const body = await response.text();
  if (!response.ok) {
    await failRun(db, runId, `Replicate refused the job (${response.status}): ${body.slice(0, 300)}`);
    return;
  }
  const predictionId = predictionIdOf(body);
  // Without an id the run is still bounded by its expiry.
  if (predictionId === null) return;
  const stillOurs = await moveRun(db, runId, ["transcribing"], { status: "transcribing", predictionId });
  // The tutor canceled while Replicate was accepting the job.
  if (!stillOurs) await cancelPrediction(env, predictionId);
}

function predictionIdOf(body: string): string | null {
  try {
    const id = (JSON.parse(body) as { id?: unknown }).id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

/** Best effort; Replicate's Cancel-After still bounds spend. */
export async function cancelPrediction(env: Env, predictionId: string): Promise<void> {
  if (!env.REPLICATE_API_TOKEN) return;
  await fetch(`${REPLICATE_PREDICTIONS_URL}/${predictionId}/cancel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.REPLICATE_API_TOKEN}` },
  }).catch(() => undefined);
}

/** Fails a run whose callback never came. */
export async function expireRun(env: Env, db: Db, runId: string): Promise<void> {
  const run = await db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run || !isRunActive(run.status)) return;
  const expired = await failRun(
    db,
    runId,
    `The analysis did not report back within ${RUN_TIMEOUT_MS / 60_000} minutes`,
  );
  if (expired && run.predictionId !== null) await cancelPrediction(env, run.predictionId);
}

// --- Worker routes ---------------------------------------------------------

/** Checks a run-scoped URL. Returns the run id, or the response to send instead. */
export async function authorizeRun(
  env: Env,
  url: URL,
  purpose: "audio" | "callback",
): Promise<string | Response> {
  const secret = env.SCORING_CALLBACK_SECRET;
  if (!secret) return new Response("scoring-not-configured", { status: 503 });
  const runId = url.searchParams.get("run") ?? "";
  const token = url.searchParams.get("token") ?? "";
  if (runId === "" || token === "" || !safeEqualText(token, await runToken(purpose, runId, secret))) {
    return new Response("unauthorized", { status: 401 });
  }
  return runId;
}

/** The lesson recording, readable only while its run is active. */
export async function serveRunAudio(env: Env, db: Db, runId: string, request: Request): Promise<Response> {
  const target = await db
    .select({ status: runs.status, audioKey: lessons.audioKey })
    .from(runs)
    .innerJoin(lessons, eq(lessons.id, runs.lessonId))
    .where(eq(runs.id, runId))
    .get();
  if (!target || !isRunActive(target.status) || target.audioKey === null) {
    return new Response("not-found", { status: 404 });
  }
  return serveObject(env.AUDIO, target.audioKey, request, "private, no-store");
}

/**
 * Takes Replicate's final prediction. A repeat or late delivery is
 * acknowledged and changes nothing.
 */
export async function acceptPrediction(
  db: Db,
  bucket: R2Bucket,
  runId: string,
  request: Request,
): Promise<Response> {
  const run = await db.select({ id: runs.id }).from(runs).where(eq(runs.id, runId)).get();
  if (!run) return new Response("not-found", { status: 404 });

  let prediction: { status?: unknown; output?: unknown; error?: unknown };
  try {
    prediction = await request.json();
  } catch {
    return new Response("bad-request", { status: 400 });
  }
  await settlePrediction(db, bucket, runId, prediction);
  return new Response("ok");
}

async function settlePrediction(
  db: Db,
  bucket: R2Bucket,
  runId: string,
  prediction: { status?: unknown; output?: unknown; error?: unknown },
): Promise<void> {
  if (prediction.status !== "succeeded") {
    const detail =
      typeof prediction.error === "string" && prediction.error !== ""
        ? prediction.error
        : "no error was reported";
    await failRun(
      db,
      runId,
      `The transcription ended as "${String(prediction.status ?? "unknown")}": ${detail}`,
    );
    return;
  }
  const output = prediction.output;
  if (output === null || typeof output !== "object") {
    await failRun(db, runId, "The transcription finished but returned nothing");
    return;
  }
  const segments = (output as { segments?: unknown }).segments;
  if (!Array.isArray(segments)) {
    await failRun(db, runId, "The analysis returned no aligned segments");
    return;
  }
  // Only the first delivery moves the run on to scoring.
  if (await moveRun(db, runId, ["transcribing"], { status: "scoring" }))
    await saveResults(db, bucket, runId, segments);
}

/** The deduplication key of a transcript span. */
const spanKey = (lineId: string, charStart: number | null, charEnd: number | null) =>
  charStart === null || charEnd === null ? `${lineId}:line` : `${lineId}:${charStart}:${charEnd}`;

const runWordsKey = (runId: string) => `runs/${runId}/words.json`;

/** Stores the heard words and the suggestions, then completes the run. */
async function saveResults(
  db: Db,
  bucket: R2Bucket,
  runId: string,
  segments: AlignedSegment[],
): Promise<void> {
  const context = await db
    .select({ lesson: lessons })
    .from(runs)
    .innerJoin(lessons, eq(lessons.id, runs.lessonId))
    .where(eq(runs.id, runId))
    .get();
  if (!context) return;
  const { lesson } = context;
  const [lineRows, existing, notes] = await Promise.all([
    db.select().from(lines).where(eq(lines.lessonId, lesson.id)),
    db
      .select({ lineId: suggestions.lineId, charStart: suggestions.charStart, charEnd: suggestions.charEnd })
      .from(suggestions)
      .where(eq(suggestions.lessonId, lesson.id)),
    db
      .select({ lineId: annotations.lineId, charStart: annotations.charStart, charEnd: annotations.charEnd })
      .from(annotations)
      .where(eq(annotations.lessonId, lesson.id)),
  ]);

  const { drafts, wordsRead } = flagWords({
    segments,
    lines: lineRows,
    audioOffsetMs: lesson.audioOffsetMs ?? 0,
    studentId: lesson.studentId,
  });

  // A span already suggested or noted is not proposed again on a rerun.
  const seen = new Set(
    [...existing, ...notes].map((span) => spanKey(span.lineId, span.charStart, span.charEnd)),
  );
  const textOf = new Map(lineRows.map((line) => [line.id, line.text]));
  const wordsKey = runWordsKey(runId);
  await bucket.put(wordsKey, JSON.stringify(heardWords(segments, lesson.audioOffsetMs ?? 0)), {
    httpMetadata: { contentType: "application/json" },
  });
  const now = Date.now();
  const inserts = [];
  for (const draft of drafts) {
    const text = textOf.get(draft.lineId)!;
    const range = normalizeRange(text, draft.charStart, draft.charEnd);
    const key = spanKey(draft.lineId, range.charStart, range.charEnd);
    if (seen.has(key)) continue;
    seen.add(key);
    inserts.push(
      db.insert(suggestions).values({
        id: crypto.randomUUID(),
        lessonId: lesson.id,
        runId,
        lineId: draft.lineId,
        note: suggestionNote(draft.word, draft.confidence, range.charStart !== null),
        ...range,
        confidence: draft.confidence,
        status: "pending",
        createdAt: now,
      }),
    );
  }
  await batch(db, [
    ...inserts,
    db
      .update(runs)
      .set({ status: "complete", wordsRead, suggestionsCreated: inserts.length, wordsKey, completedAt: now })
      .where(and(eq(runs.id, runId), eq(runs.status, "scoring"))),
  ]);
}

/** A run's heard words, for either member of the lesson. Each run's words never change. */
export async function serveRunWords(
  db: Db,
  bucket: R2Bucket,
  user: User,
  runId: string,
  request: Request,
): Promise<Response> {
  const run = await db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) throw notFound("Analysis run not found");
  await ownLesson(db, user, run.lessonId);
  if (run.wordsKey === null) throw notFound("This analysis has no words");
  return serveObject(bucket, run.wordsKey, request, "private, max-age=86400, immutable");
}

/** The words URL of the lesson's latest complete analysis. */
export async function heardWordsUrl(db: Db, lessonId: string): Promise<string | null> {
  const run = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.lessonId, lessonId), eq(runs.status, "complete"), isNotNull(runs.wordsKey)))
    .orderBy(desc(runs.completedAt))
    .get();
  return run ? `/api/runs/${run.id}/words` : null;
}

/** Drops the words of every run of a lesson whose recording was replaced. */
export async function forgetRunWords(db: Db, bucket: R2Bucket, lessonId: string): Promise<void> {
  const stale = await db
    .select({ wordsKey: runs.wordsKey })
    .from(runs)
    .where(and(eq(runs.lessonId, lessonId), isNotNull(runs.wordsKey)));
  if (stale.length === 0) return;
  await db.update(runs).set({ wordsKey: null }).where(eq(runs.lessonId, lessonId));
  await bucket.delete(stale.map((run) => run.wordsKey!));
}

// --- Suggestions -----------------------------------------------------------

async function pendingSuggestion(db: Db, user: User, suggestionId: string) {
  const suggestion = await db.select().from(suggestions).where(eq(suggestions.id, suggestionId)).get();
  if (!suggestion) throw notFound("Suggestion not found");
  const lesson = await tutorLesson(db, user, suggestion.lessonId);
  if (suggestion.status !== "pending") throw conflict("That suggestion has already been dealt with");
  return { suggestion, lesson };
}

/** Turns a suggestion into a note on the student's queue. The tutor may reword and retype it. */
export async function confirmSuggestion(
  db: Db,
  user: User,
  suggestionId: string,
  input: { note?: string; type?: AnnotationType },
): Promise<{ id: string }> {
  const { suggestion, lesson } = await pendingSuggestion(db, user, suggestionId);
  const line = await lessonLine(db, lesson, suggestion.lineId);

  const now = Date.now();
  const { id, statements } = insertAnnotation(
    db,
    {
      lesson,
      line,
      type: input.type ?? "pronunciation",
      note: normalizeNote(input.note ?? suggestion.note),
      range: normalizeRange(line.text, suggestion.charStart, suggestion.charEnd),
      // The confirming tutor owns the note.
      authorId: user.id,
      source: "auto",
    },
    now,
  );
  await batch(db, [
    ...statements,
    db
      .update(suggestions)
      .set({ status: "confirmed", annotationId: id, reviewedBy: user.id, reviewedAt: now })
      .where(eq(suggestions.id, suggestion.id)),
  ]);
  return { id };
}

/** A dismissed suggestion stays, so a rerun does not propose the same span. */
export async function dismissSuggestion(db: Db, user: User, suggestionId: string): Promise<void> {
  const { suggestion } = await pendingSuggestion(db, user, suggestionId);
  await db
    .update(suggestions)
    .set({ status: "dismissed", reviewedBy: user.id, reviewedAt: Date.now() })
    .where(eq(suggestions.id, suggestion.id));
}
