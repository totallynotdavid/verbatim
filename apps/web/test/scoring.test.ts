import { describe, expect, it, vi } from "vitest";
import type { DueCard, HeardWord, Review } from "@verbatim/contract";
import { audioBytes, ORIGIN, pair, recordedLesson, runJob, send, signUp } from "./helpers";

const REPLICATE = "https://api.replicate.com/v1/predictions";

/** Replicate accepts every prediction as pred-1 and every cancel. Returns the calls it saw. */
function stubReplicate(answer: () => Response = () => Response.json({ id: "pred-1" }, { status: 201 })) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === REPLICATE) return answer();
    if (url === `${REPLICATE}/pred-1/cancel`) return Response.json({});
    throw new Error(`unexpected fetch ${url}`);
  });
  return calls;
}

const pathOf = (url: string) => {
  const parsed = new URL(url);
  expect(parsed.origin).toBe(ORIGIN);
  return parsed.pathname + parsed.search;
};

describe("lesson analysis", () => {
  it("submits the recording, turns low-confidence student words into suggestions, and ignores a repeat callback", async () => {
    const { tutor, student } = await pair();
    const { lessonId, lineIds } = await recordedLesson(tutor, student);
    const calls = stubReplicate();

    expect(await student.status(`/api/lessons/${lessonId}/runs`, "POST")).toBe(403);
    const { id: runId } = await tutor.call<{ id: string }>(`/api/lessons/${lessonId}/runs`, "POST");
    expect(await tutor.status(`/api/lessons/${lessonId}/runs`, "POST")).toBe(409);

    expect(await runJob({ kind: "submit-run", runId, origin: ORIGIN })).toEqual({
      acked: true,
      retryDelay: undefined,
    });
    expect(calls).toHaveLength(1);
    const { input, webhook } = calls[0]!.body as { input: { audio_file: string }; webhook: string };

    // Replicate reads the recording through the run's own URL, and only with its token.
    const audio = await send(pathOf(input.audio_file));
    expect(audio.status).toBe(200);
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(audioBytes(4096));
    expect((await send(pathOf(input.audio_file).replace(/token=[^&]+/, "token=forged"))).status).toBe(401);
    expect((await send(pathOf(webhook).replace("/scoring/whisperx", "/scoring/audio"))).status).toBe(401);

    const prediction = {
      status: "succeeded",
      output: {
        segments: [
          {
            words: [
              { word: "I", start: 2.1, score: 0.1 },
              { word: "went", start: 2.3, end: 2.6, score: 0.9 },
              { word: "library,", start: 2.9, score: 0.2 },
              { word: "read", start: 5.1, score: 0.1 },
            ],
          },
        ],
      },
    };
    const deliver = () => send(pathOf(webhook), { method: "POST", json: prediction });
    expect((await deliver()).status).toBe(200);
    expect((await deliver()).status).toBe(200);

    const review = await tutor.call<Review>(`/api/lessons/${lessonId}`);
    expect(review.analysis?.run).toMatchObject({
      id: runId,
      status: "complete",
      wordsRead: 4,
      suggestionsCreated: 1,
    });
    // Only "library": "I" is too short, "went" is clear, and "read" is the tutor's line.
    const [suggestion] = review.analysis!.suggestions;
    expect(review.analysis!.suggestions).toHaveLength(1);
    expect(suggestion).toMatchObject({ lineId: lineIds[1], charStart: 14, charEnd: 21, confidence: 0.2 });
    expect((await student.call<Review>(`/api/lessons/${lessonId}`)).analysis).toBeNull();

    // Both members read every heard word on the lesson clock; a word without an end ends where it starts.
    const wordsUrl = `/api/runs/${runId}/words`;
    expect(review.heardWordsUrl).toBe(wordsUrl);
    expect((await student.call<Review>(`/api/lessons/${lessonId}`)).heardWordsUrl).toBe(wordsUrl);
    expect(await student.call<HeardWord[]>(wordsUrl)).toEqual([
      { word: "I", startMs: 2100, endMs: 2100, score: 0.1 },
      { word: "went", startMs: 2300, endMs: 2600, score: 0.9 },
      { word: "library,", startMs: 2900, endMs: 2900, score: 0.2 },
      { word: "read", startMs: 5100, endMs: 5100, score: 0.1 },
    ]);
    expect(await (await signUp()).status(wordsUrl)).toBe(403);

    // A finished run no longer exposes its recording.
    expect((await send(pathOf(input.audio_file))).status).toBe(404);

    await tutor.call(`/api/suggestions/${suggestion!.id}/confirm`, "POST", {
      note: "Stress the first syllable.",
    });
    expect(await tutor.status(`/api/suggestions/${suggestion!.id}/dismiss`, "POST")).toBe(409);
    const queue = await student.call<{ due: DueCard[] }>("/api/cards/due");
    expect(queue.due.map((card) => card.annotation.note)).toEqual(["Stress the first syllable."]);

    // A new recording makes the old timings meaningless.
    const replaced = await tutor.send(`/api/lessons/${lessonId}/audio?durationMs=6000`, {
      method: "PUT",
      raw: { body: audioBytes(2048), type: "audio/webm" },
    });
    expect(replaced.status).toBe(200);
    expect((await tutor.call<Review>(`/api/lessons/${lessonId}`)).heardWordsUrl).toBeNull();
    expect(await tutor.status(wordsUrl)).toBe(404);
  });

  it("fails a run Replicate refuses", async () => {
    const { tutor, student } = await pair();
    const { lessonId } = await recordedLesson(tutor, student);
    stubReplicate(() => new Response("invalid version", { status: 422 }));

    const { id: runId } = await tutor.call<{ id: string }>(`/api/lessons/${lessonId}/runs`, "POST");
    expect((await runJob({ kind: "submit-run", runId, origin: ORIGIN })).acked).toBe(true);

    const { run } = (await tutor.call<Review>(`/api/lessons/${lessonId}`)).analysis!;
    expect(run).toMatchObject({
      status: "failed",
      error: "Replicate refused the job (422): invalid version",
    });
  });

  it("expires a run whose callback never came and cancels its prediction", async () => {
    const { tutor, student } = await pair();
    const { lessonId } = await recordedLesson(tutor, student);
    const calls = stubReplicate();

    const { id: runId } = await tutor.call<{ id: string }>(`/api/lessons/${lessonId}/runs`, "POST");
    await runJob({ kind: "submit-run", runId, origin: ORIGIN });
    expect((await runJob({ kind: "expire-run", runId })).acked).toBe(true);

    const { run } = (await tutor.call<Review>(`/api/lessons/${lessonId}`)).analysis!;
    expect(run).toMatchObject({
      status: "failed",
      error: "The analysis did not report back within 30 minutes",
    });
    expect(calls.map((call) => call.url)).toEqual([REPLICATE, `${REPLICATE}/pred-1/cancel`]);
    // A new run may start once the old one ended.
    expect(await tutor.status(`/api/lessons/${lessonId}/runs`, "POST")).toBe(201);
  });
});
