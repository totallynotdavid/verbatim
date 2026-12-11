import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_SCORED_TEXT_LENGTH,
  readingParts,
  type Review,
  type ReviewQueue,
  type Trends,
} from "@verbatim/contract";
import { audioBytes, pair, recordedLesson, runJob, type Client } from "./helpers";

const DAY = 86_400_000;

/** A paired lesson with a pronunciation note on "library" in the student's line. */
async function notedLesson() {
  const { tutor, student } = await pair();
  const { lessonId, lineIds } = await recordedLesson(tutor, student);
  const { id: annotationId } = await tutor.call<{ id: string }>(
    `/api/lessons/${lessonId}/annotations`,
    "POST",
    {
      lineId: lineIds[1],
      type: "pronunciation",
      note: "  Stress the first syllable.  ",
      charStart: 14,
      charEnd: 21,
    },
  );
  const queue = await student.call<ReviewQueue>("/api/cards/due");
  return { tutor, student, lessonId, lineIds, annotationId, cardId: queue.due[0]!.id };
}

/** The R2 object behind a model take's URL. */
const storedModel = (url: string) =>
  env.AUDIO.get(`models/${new URL(url, "http://x").searchParams.get("take")}`);

const recordRetry = (client: Client, cardId: string, query: string, bytes = 512) =>
  client.send(`/api/cards/${cardId}/retries?${query}`, {
    method: "POST",
    raw: { body: audioBytes(bytes), type: "audio/webm;codecs=opus" },
  });

describe("notes", () => {
  it("anchors a note to a word range, and only its author changes it", async () => {
    const { tutor, student, lessonId, lineIds, annotationId } = await notedLesson();
    const note = (json: Record<string, unknown>) =>
      tutor.status(`/api/lessons/${lessonId}/annotations`, "POST", {
        lineId: lineIds[1],
        type: "grammar",
        ...json,
      });

    expect(await note({ note: "x".repeat(2001) })).toBe(400);
    expect(await note({ note: "x", charStart: 3 })).toBe(400);
    expect(await note({ note: "x", charStart: 30, charEnd: 40 })).toBe(400);
    expect(await note({ note: "x", lineId: "missing" })).toBe(404);

    expect(await student.status(`/api/annotations/${annotationId}`, "PATCH", { note: "mine now" })).toBe(403);
    expect(await student.status(`/api/annotations/${annotationId}`, "DELETE")).toBe(403);
    await tutor.call(`/api/annotations/${annotationId}`, "PATCH", { type: "filler" });

    const review = await student.call<Review>(`/api/lessons/${lessonId}`);
    expect(review.annotations).toEqual([
      expect.objectContaining({
        id: annotationId,
        type: "filler",
        note: "Stress the first syllable.",
        charStart: 14,
        charEnd: 21,
        authorName: "Tina Tutor",
        isOwn: false,
      }),
    ]);
  });
});

describe("review schedule", () => {
  it("schedules a card by SM-2 from the grades the student gives", async () => {
    const { student, cardId } = await notedLesson();
    const start = Date.now();
    const grade = async (value: number, daysLater: number) => {
      vi.setSystemTime(start + daysLater * DAY);
      return student.call<{
        interval: number;
        ease: number;
        repetitions: number;
        lapses: number;
        dueAt: number;
      }>(`/api/cards/${cardId}/grade`, "POST", { grade: value });
    };

    // Intervals 1, 6, then the previous interval times the ease; a failed grade starts over.
    expect(await grade(5, 0)).toMatchObject({ interval: 1, repetitions: 1, lapses: 0, ease: 2.6 });
    expect(await grade(5, 1)).toMatchObject({ interval: 6, repetitions: 2, ease: 2.7 });
    const third = await grade(4, 7);
    expect(third).toMatchObject({ interval: 16, repetitions: 3 });
    expect(third.ease).toBeCloseTo(2.7);
    expect(third.dueAt).toBe(start + 23 * DAY);
    const lapse = await grade(1, 23);
    expect(lapse).toMatchObject({ interval: 1, repetitions: 0, lapses: 1 });
    expect(lapse.ease).toBeCloseTo(2.16);

    const queue = await student.call<ReviewQueue>("/api/cards/due");
    expect(queue.due).toEqual([]);
    expect(queue.upcoming).toEqual({ total: 1, withinWeek: 1, nextDueAt: start + 24 * DAY });
    expect(await student.status(`/api/cards/${cardId}/grade`, "POST", { grade: 6 })).toBe(400);
  });
});

describe("retry takes", () => {
  it("accepts takes on pronunciation, filler and corrected notes, within the size and length caps", async () => {
    const { tutor, student, lessonId, lineIds, cardId } = await notedLesson();
    const { id: grammarId } = await tutor.call<{ id: string }>(
      `/api/lessons/${lessonId}/annotations`,
      "POST",
      {
        lineId: lineIds[1],
        type: "grammar",
        note: "Past tense is right here.",
        correction: "   ",
      },
    );
    const grammarCard = (await student.call<ReviewQueue>("/api/cards/due")).due.find(
      (card) => card.annotation.type === "grammar",
    )!;
    expect(grammarCard.annotation.correction).toBeNull();

    expect((await recordRetry(student, grammarCard.id, "durationMs=3000")).status).toBe(400);
    await tutor.call(`/api/annotations/${grammarId}`, "PATCH", {
      note: "  ",
      correction: "I went to the library.",
    });
    expect((await recordRetry(student, grammarCard.id, "durationMs=3000")).status).toBe(201);
    const corrected = (await student.call<ReviewQueue>("/api/cards/due")).due.find(
      (card) => card.id === grammarCard.id,
    )!;
    expect(corrected.annotation).toMatchObject({ note: "", correction: "I went to the library." });
    expect((await recordRetry(student, cardId, "durationMs=120001")).status).toBe(400);
    expect((await recordRetry(student, cardId, "durationMs=3000", 10_000_001)).status).toBe(413);
    expect((await recordRetry(student, cardId, "durationMs=3000")).status).toBe(201);
  });

  it("scores a take with OpenPronounce, waiting out a cold start", async () => {
    const { student, cardId } = await notedLesson();
    const sent: { expected: unknown; key: string | null; type: string | undefined }[] = [];
    let answer = new Response("starting", { status: 503 });
    vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url !== "https://openpronounce.test/pronunciation")
        throw new Error(`unexpected fetch ${request.url}`);
      const form = await request.formData();
      sent.push({
        expected: form.get("expected_text"),
        key: request.headers.get("Modal-Key"),
        type: (form.get("file") as File | null)?.type,
      });
      return answer;
    });

    const res = await recordRetry(student, cardId, "durationMs=3000");
    const { id: retryId } = (await res.json()) as { id: string };
    expect(await runJob({ kind: "score-retry", retryId }, 1)).toEqual({ acked: false, retryDelay: 30 });
    const scoring = (await student.call<ReviewQueue>("/api/cards/due")).due[0]!.retries[0]!;
    expect(scoring.score).toMatchObject({ status: "scoring", expectedText: "library" });

    answer = Response.json({
      score: 0.82,
      transcribe: "library",
      differences: {
        errors: [
          { word: "library", expected: "laɪbrɛri", actual: "laɪbri", confidence: 0.6 },
          { word: "yesterday", expected: "jɛstərdeɪ", actual: "jɛstədeɪ" },
        ],
      },
    });
    expect(await runJob({ kind: "score-retry", retryId }, 2)).toEqual({ acked: true, retryDelay: undefined });
    expect(sent).toEqual([
      { expected: "library", key: env.OPENPRONOUNCE_KEY, type: "audio/webm" },
      { expected: "library", key: env.OPENPRONOUNCE_KEY, type: "audio/webm" },
    ]);

    const [take] = (await student.call<ReviewQueue>("/api/cards/due")).due[0]!.retries;
    expect(take).toMatchObject({ id: retryId, url: `/api/retries/${retryId}/audio`, durationMs: 3000 });
    expect(take!.score).toEqual({
      status: "complete",
      expectedText: "library",
      score: 0.82,
      transcript: "library",
      words: [
        { word: "yesterday", expected: "jɛstərdeɪ", heard: "jɛstədeɪ", confidence: 1 },
        { word: "library", expected: "laɪbrɛri", heard: "laɪbri", confidence: 0.6 },
      ],
      error: null,
    });
    // A repeated delivery leaves the score alone.
    expect(await runJob({ kind: "score-retry", retryId }, 3)).toEqual({ acked: true, retryDelay: undefined });
    expect(sent).toHaveLength(2);
  });

  it("scores a take on a corrected note against the correction, not the words said", async () => {
    const { tutor, student, lessonId, lineIds } = await notedLesson();
    await tutor.call(`/api/lessons/${lessonId}/annotations`, "POST", {
      lineId: lineIds[1],
      type: "word-choice",
      note: "Say where you went more precisely.",
      correction: "  I went to the public library.  ",
      charStart: 0,
      charEnd: 21,
    });
    const card = (await student.call<ReviewQueue>("/api/cards/due")).due.find(
      (due) => due.annotation.type === "word-choice",
    )!;
    expect(card.annotation.correction).toBe("I went to the public library.");
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
      sent.push((await new Request(input, init).formData()).get("expected_text"));
      return Response.json({ score: 0.9, transcribe: "I went to the public library" });
    });

    const { id: retryId } = (await (await recordRetry(student, card.id, "durationMs=3000")).json()) as {
      id: string;
    };
    await runJob({ kind: "score-retry", retryId }, 1);
    expect(sent).toEqual(["I went to the public library."]);
  });

  it("fails a take OpenPronounce still cannot take on the last attempt", async () => {
    const { student, cardId } = await notedLesson();
    vi.stubGlobal("fetch", async () => new Response("starting", { status: 503 }));
    const { id: retryId } = (await (await recordRetry(student, cardId, "durationMs=3000")).json()) as {
      id: string;
    };
    expect(await runJob({ kind: "score-retry", retryId }, 10)).toEqual({
      acked: true,
      retryDelay: undefined,
    });
    const [take] = (await student.call<ReviewQueue>("/api/cards/due")).due[0]!.retries;
    expect(take!.score).toMatchObject({ status: "failed", error: "OpenPronounce answered 503" });
  });

  it("deletes the take audio with its note", async () => {
    const { tutor, student, annotationId, cardId } = await notedLesson();
    const { id: retryId } = (await (await recordRetry(student, cardId, "durationMs=3000")).json()) as {
      id: string;
    };
    const audio = await tutor.send(`/api/retries/${retryId}/audio`);
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(audioBytes(512));

    await tutor.call(`/api/annotations/${annotationId}`, "DELETE");
    expect(await student.call<ReviewQueue>("/api/cards/due")).toMatchObject({ due: [] });
    expect(await tutor.status(`/api/retries/${retryId}/audio`)).toBe(404);
    expect(await env.AUDIO.get(`retries/${retryId}`)).toBeNull();
  });

  it("lets the note's author record a model take that both people hear on the card", async () => {
    const { tutor, student, annotationId } = await notedLesson();
    const recordModel = (client: Client, query: string, bytes = 256) =>
      client.send(`/api/annotations/${annotationId}/model?${query}`, {
        method: "PUT",
        raw: { body: audioBytes(bytes), type: "audio/webm;codecs=opus" },
      });

    expect((await recordModel(student, "durationMs=2000")).status).toBe(403);
    expect((await recordModel(tutor, "durationMs=31000")).status).toBe(400);
    expect((await recordModel(tutor, "durationMs=2000", 3_000_001)).status).toBe(413);

    const first = (await (await recordModel(tutor, "durationMs=2000")).json()) as { url: string };
    const second = (await (await recordModel(tutor, "durationMs=2500", 300)).json()) as { url: string };
    expect(second.url).not.toBe(first.url);
    const { model } = (await student.call<ReviewQueue>("/api/cards/due")).due[0]!.annotation;
    expect(model).toEqual({ url: second.url, durationMs: 2500 });
    const audio = await student.send(model!.url);
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(audioBytes(300));
    expect(await storedModel(first.url)).toBeNull();

    expect(await student.status(`/api/annotations/${annotationId}/model`, "DELETE")).toBe(403);
    await tutor.call(`/api/annotations/${annotationId}/model`, "DELETE");
    expect((await student.call<ReviewQueue>("/api/cards/due")).due[0]!.annotation.model).toBeNull();
    expect(await student.status(model!.url)).toBe(404);
    expect(await storedModel(second.url)).toBeNull();
  });
});

describe("trends", () => {
  it("counts the student's words and the terms flagged across lessons", async () => {
    const { tutor, student } = await pair();
    for (const _ of [1, 2]) {
      const { lessonId, lineIds } = await recordedLesson(tutor, student);
      await tutor.call(`/api/lessons/${lessonId}/annotations`, "POST", {
        lineId: lineIds[1],
        type: "pronunciation",
        note: "Three syllables.",
        charStart: 14,
        charEnd: 21,
      });
    }
    const trends = await tutor.call<Trends>("/api/trends");
    expect(trends.student).toEqual({ id: student.id, name: "Sam Student" });
    expect(trends.lessons.map((lesson) => [lesson.studentWords, lesson.annotationCount])).toEqual([
      [6, 1],
      [6, 1],
    ]);
    expect(trends.recurring).toEqual([
      expect.objectContaining({
        term: "library",
        count: 2,
        lessonCount: 2,
        anchoredCount: 2,
        types: ["pronunciation"],
      }),
    ]);
  });
});

const recordPractice = (client: Client, itemId: string, query: string, bytes = 512) =>
  client.send(`/api/agenda/${itemId}/takes?${query}`, {
    method: "POST",
    raw: { body: audioBytes(bytes), type: "audio/webm;codecs=opus" },
  });
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;

describe("practice takes", () => {
  it("splits a reading into paragraphs, and a long paragraph into whole sentences under the score limit", () => {
    const sentence = `${"word ".repeat(39)}end.`;
    const long = Array.from({ length: 5 }, () => sentence).join(" ");
    const parts = readingParts(`First paragraph.\n\n  ${long}  \n\n\n`);
    expect(parts[0]).toBe("First paragraph.");
    expect(parts.slice(1).join(" ")).toBe(long);
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts.slice(1)) {
      expect(part.length).toBeLessThanOrEqual(MAX_SCORED_TEXT_LENGTH);
      expect(part.endsWith("end.")).toBe(true);
    }
  });

  it("records a take on one part of a planned reading, scores it, and deletes its audio with the plan", async () => {
    const { tutor, student } = await pair();
    const { id: lessonId } = await student.call<{ id: string }>("/api/lessons/plan", "POST", {});
    const { id: readingId } = await tutor.call<{ id: string }>(`/api/lessons/${lessonId}/agenda`, "POST", {
      kind: "reading",
      text: "Peru",
      body: "Peru is in South America.\n\nLima is its capital.",
    });
    const { id: topicId } = await tutor.call<{ id: string }>(`/api/lessons/${lessonId}/agenda`, "POST", {
      kind: "topic",
      text: "Your last trip",
    });

    const refused = [
      [readingId, "durationMs=3000", 512, 400],
      [readingId, "durationMs=3000&part=2", 512, 400],
      [topicId, "durationMs=3000&part=0", 512, 400],
      [readingId, "durationMs=180001&part=1", 512, 400],
      [readingId, "durationMs=3000&part=1", 10_000_001, 413],
    ] as const;
    for (const [itemId, query, bytes, status] of refused)
      expect([query, (await recordPractice(student, itemId, query, bytes)).status]).toEqual([query, status]);

    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
      sent.push((await new Request(input, init).formData()).get("expected_text"));
      return Response.json({
        score: 0.7,
        transcribe: "lima is its capital",
        differences: {
          errors: [{ word: "capital", expected: "kæpɪtəl", actual: "kapital", confidence: 0.8 }],
        },
      });
    });
    const readingTake = await idOf(await recordPractice(student, readingId, "durationMs=3000&part=1"));
    const topicTake = await idOf(await recordPractice(student, topicId, "durationMs=60000"));
    const agenda = async () => (await tutor.call<Review>(`/api/lessons/${lessonId}`)).agenda;
    expect((await agenda())[0]!.takes).toEqual([
      expect.objectContaining({
        id: readingTake,
        url: `/api/practice/${readingTake}/audio`,
        expectedText: "Lima is its capital.",
        recordedBy: student.id,
        score: expect.objectContaining({ status: "scoring", expectedText: "Lima is its capital." }),
      }),
    ]);

    expect(await runJob({ kind: "score-practice", takeId: readingTake })).toEqual({
      acked: true,
      retryDelay: undefined,
    });
    expect(sent).toEqual(["Lima is its capital."]);
    const [reading, topic] = await agenda();
    expect(reading!.takes[0]!.score).toEqual({
      status: "complete",
      expectedText: "Lima is its capital.",
      score: 0.7,
      transcript: "lima is its capital",
      words: [{ word: "capital", expected: "kæpɪtəl", heard: "kapital", confidence: 0.8 }],
      error: null,
    });
    expect(topic!.takes).toEqual([
      expect.objectContaining({ id: topicTake, expectedText: null, durationMs: 60000, score: null }),
    ]);

    expect((await tutor.send(`/api/practice/${topicTake}/audio`)).status).toBe(200);
    expect(await tutor.status(`/api/practice/${topicTake}`, "DELETE")).toBe(403);
    expect(await student.status(`/api/practice/${topicTake}`, "DELETE")).toBe(204);
    expect(await env.AUDIO.get(`practice/${topicTake}`)).toBeNull();
    expect(await env.AUDIO.get(`practice/${readingTake}`)).not.toBeNull();

    await tutor.call(`/api/lessons/${lessonId}`, "DELETE");
    expect(await env.AUDIO.get(`practice/${readingTake}`)).toBeNull();
  });
});
