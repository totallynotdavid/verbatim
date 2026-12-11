import type { ScoredWord } from "@verbatim/contract";
import { reason } from "./errors";

/** Word errors kept on a score. */
const MAX_SCORED_WORDS = 12;

/** OpenPronounce is starting or overloaded; the same take can be sent again later. */
export class Unavailable extends Error {}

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

async function askOpenPronounce(env: Env, base: string, audio: R2ObjectBody, expectedText: string) {
  const form = new FormData();
  // The browser records WebM; the name tells ffmpeg the container.
  form.append(
    "file",
    new Blob([await audio.arrayBuffer()], { type: audio.httpMetadata?.contentType }),
    "take.webm",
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

export type PronunciationResult =
  | { status: "complete"; score: number | null; transcript: string | null; words: ScoredWord[] }
  | { status: "failed"; error: string };

/**
 * OpenPronounce's reading of one stored take against the text it should say.
 * Throws Unavailable while the service cannot take it and attempts remain;
 * any other failure comes back as a failed result.
 */
export async function readPronunciation(
  env: Env,
  base: string,
  audioKey: string,
  expectedText: string,
  lastAttempt: boolean,
): Promise<PronunciationResult> {
  try {
    const audio = await env.AUDIO.get(audioKey);
    if (!audio) throw new Error("That take is no longer stored");
    const payload = await askOpenPronounce(env, base, audio, expectedText);
    const detail = (payload ?? {}) as Record<string, unknown>;
    return {
      status: "complete",
      score: typeof detail.score === "number" ? detail.score : null,
      transcript: typeof detail.transcribe === "string" ? detail.transcribe : null,
      words: scoredWords(payload),
    };
  } catch (cause) {
    if (cause instanceof Unavailable && !lastAttempt) throw cause;
    return { status: "failed", error: reason(cause, "That take could not be scored") };
  }
}
