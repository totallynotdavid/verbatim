import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { LessonSummary, Me, Review, SearchHit } from "@verbatim/contract";
import { audioBytes, ORIGIN, pair, recordedLesson, signUp } from "./helpers";

describe("pairing", () => {
  it("pairs one tutor with one student through a single-use invite", async () => {
    const tutor = await signUp("Tina Tutor");
    const student = await signUp("Sam Student");
    const otherTutor = await signUp("Tom Tutor");

    expect(await tutor.status("/api/invite", "POST")).toBe(400);
    await tutor.call("/api/me/role", "POST", { role: "tutor" });
    expect(await tutor.status("/api/me/role", "POST", { role: "student" })).toBe(409);
    await student.call("/api/me/role", "POST", { role: "student" });
    await otherTutor.call("/api/me/role", "POST", { role: "tutor" });

    const { code } = await tutor.call<{ code: string }>("/api/invite", "POST");
    expect(await tutor.status("/api/invite/accept", "POST", { code })).toBe(400);
    expect(await otherTutor.status("/api/invite/accept", "POST", { code })).toBe(400);
    expect(await student.status("/api/invite/accept", "POST", { code: "nope" })).toBe(400);
    await student.call("/api/invite/accept", "POST", { code });

    const me = await student.call<Me>("/api/me");
    expect(me.partner).toEqual({
      id: tutor.id,
      name: "Tina Tutor",
      role: "tutor",
      picture: null,
      recordingConsent: null,
    });
    expect(await student.status("/api/invite", "POST")).toBe(409);

    // A lesson waits for both people to answer yes, and each sees the other's answer.
    expect(await tutor.status("/api/lessons", "POST")).toBe(400);
    await tutor.call("/api/me/consent", "POST", { consent: "yes" });
    await student.call("/api/me/consent", "POST", { consent: "no" });
    expect((await tutor.call<Me>("/api/me")).partner?.recordingConsent).toBe("no");
    expect(await tutor.status("/api/lessons", "POST")).toBe(400);
    await student.call("/api/me/consent", "POST", { consent: "yes" });
    expect(await student.status("/api/lessons", "POST")).toBe(201);
  });

  it("lets a person without a role accept an invite link and take the open side", async () => {
    const student = await signUp("Sara Student");
    const newcomer = await signUp("Nico Newcomer");
    await student.call("/api/me/role", "POST", { role: "student" });
    const { code } = await student.call<{ code: string }>("/api/invite", "POST");

    expect(await student.status(`/api/invite/${code}`)).toBe(400);
    expect(await newcomer.call(`/api/invite/${code.toLowerCase()}`)).toEqual({
      inviter: { name: "Sara Student", role: "student" },
      role: "tutor",
    });
    await newcomer.call("/api/invite/accept", "POST", { code });

    const me = await newcomer.call<Me>("/api/me");
    expect(me).toMatchObject({ role: "tutor", partner: { id: student.id, role: "student" } });
    expect(await newcomer.status(`/api/invite/${code}`)).toBe(409);
  });
});

describe("lesson capture", () => {
  it("stores caption lines once, matches speakers by name, and closes on finish", async () => {
    const { tutor, student } = await pair();
    const { id } = await tutor.call<{ id: string }>("/api/lessons", "POST");
    const first = [
      { order: 0, text: "Hello there.", startMs: 0, endMs: 900, speakerLabel: "tina tutor" },
      { order: 1, text: "Hi!", startMs: 900, endMs: 1500, speakerLabel: "Someone Else" },
    ];
    expect(await student.call(`/api/lessons/${id}/lines`, "POST", { lines: first })).toEqual({
      inserted: 2,
      skipped: 0,
    });
    // The extension resends after a dropped request; stored orders are skipped.
    const resend = [...first, { order: 2, text: "Shall we start?", startMs: 1500, endMs: 3000 }];
    expect(await tutor.call(`/api/lessons/${id}/lines`, "POST", { lines: resend })).toEqual({
      inserted: 1,
      skipped: 2,
    });

    const review = await student.call<Review>(`/api/lessons/${id}`);
    expect(review.lines.map((line) => [line.order, line.speakerId, line.speakerLabel])).toEqual([
      [0, tutor.id, "tina tutor"],
      [1, null, "Someone Else"],
      [2, null, null],
    ]);

    expect(await tutor.call(`/api/lessons/${id}/finish`, "POST")).toEqual({ status: "processing" });
    expect(await tutor.status(`/api/lessons/${id}/lines`, "POST", { lines: resend })).toBe(409);
    expect(await tutor.call(`/api/lessons/${id}/abandon-audio`, "POST")).toEqual({ status: "incomplete" });
    const [summary] = await student.call<LessonSummary[]>("/api/lessons");
    expect(summary).toMatchObject({ id, status: "incomplete", hasAudio: false, partnerName: "Tina Tutor" });
  });

  it("keeps a lesson and its recording to its two members", async () => {
    const { tutor, student } = await pair();
    const { lessonId } = await recordedLesson(tutor, student);
    const stranger = await signUp("Stan Stranger");
    expect(await stranger.status(`/api/lessons/${lessonId}`)).toBe(403);
    expect(await stranger.status(`/api/lessons/${lessonId}/audio`)).toBe(403);
    expect(await stranger.status(`/api/lessons/${lessonId}/lines`, "POST", { lines: [] })).toBe(403);
    expect(await tutor.status(`/api/lessons/missing`)).toBe(404);
    expect((await exports.default.fetch(`${ORIGIN}/api/lessons/${lessonId}`)).status).toBe(401);
  });
});

describe("lesson recording", () => {
  it("refuses audio before finish and audio without a length", async () => {
    const { tutor } = await pair();
    const { id } = await tutor.call<{ id: string }>("/api/lessons", "POST");
    const upload = { method: "PUT", raw: { body: audioBytes(64), type: "audio/webm" } };
    expect((await tutor.send(`/api/lessons/${id}/audio?durationMs=1000`, upload)).status).toBe(409);

    await tutor.call(`/api/lessons/${id}/finish`, "POST");
    // A plain stream has no Content-Length, so the upload size is unknown.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(audioBytes(64));
        controller.close();
      },
    });
    const streamed = await exports.default.fetch(
      new Request(`${ORIGIN}/api/lessons/${id}/audio?durationMs=1000`, {
        method: "PUT",
        headers: { Cookie: tutor.cookie, "Content-Type": "audio/webm" },
        body,
      }),
    );
    expect(streamed.status).toBe(411);
  });

  it("serves the recording with ranges and revalidation, and replaces it on a second upload", async () => {
    const { tutor, student } = await pair();
    const { lessonId } = await recordedLesson(tutor, student);
    const path = `/api/lessons/${lessonId}/audio`;

    const whole = await student.send(path);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("Content-Type")).toBe("audio/webm");
    expect(whole.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(audioBytes(4096));

    const part = await student.send(path, { headers: { Range: "bytes=100-199" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("Content-Range")).toBe("bytes 100-199/4096");
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(audioBytes(4096).slice(100, 200));

    const etag = whole.headers.get("ETag")!;
    expect((await student.send(path, { headers: { "If-None-Match": etag } })).status).toBe(304);

    const replaced = await tutor.send(`${path}?durationMs=7000&offsetMs=-250`, {
      method: "PUT",
      raw: { body: audioBytes(2048), type: "audio/ogg; codecs=opus" },
    });
    expect(await replaced.json()).toEqual({ status: "ready" });
    const fresh = await student.send(path, { headers: { "If-None-Match": etag } });
    expect(fresh.status).toBe(200);
    expect(fresh.headers.get("Content-Type")).toBe("audio/ogg");
    expect((await fresh.arrayBuffer()).byteLength).toBe(2048);
    expect((await student.call<Review>(`/api/lessons/${lessonId}`)).audio).toEqual({
      url: path,
      durationMs: 7000,
      offsetMs: -250,
    });
  });
});

describe("lesson plans", () => {
  it("lets both people fill an agenda that the next call records into", async () => {
    const { tutor, student } = await pair();
    const { id } = await student.call<{ id: string }>("/api/lessons/plan", "POST", {
      title: "  Countries  ",
    });
    await student.call(`/api/lessons/${id}/agenda`, "POST", {
      kind: "topic",
      text: "Where I want to travel",
    });
    const { id: readingId } = await tutor.call<{ id: string }>(`/api/lessons/${id}/agenda`, "POST", {
      kind: "reading",
      text: "Peru",
      body: "Peru is a country in South America.",
    });
    expect(await tutor.status(`/api/lessons/${id}/agenda`, "POST", { kind: "reading", text: "Chile" })).toBe(
      400,
    );
    expect(await student.status(`/api/agenda/${readingId}`, "DELETE")).toBe(403);
    const upload = { method: "PUT", raw: { body: audioBytes(64), type: "audio/webm" } };
    expect((await tutor.send(`/api/lessons/${id}/audio?durationMs=1000`, upload)).status).toBe(409);

    const [planned] = await tutor.call<LessonSummary[]>("/api/lessons");
    expect(planned).toMatchObject({
      id,
      status: "planned",
      title: "Countries",
      agenda: ["Where I want to travel", "Peru"],
    });

    // Starting a call takes the plan instead of opening an empty lesson.
    expect(await tutor.call<{ id: string }>("/api/lessons", "POST")).toEqual({ id });
    const review = await student.call<Review>(`/api/lessons/${id}`);
    expect(review.lesson).toMatchObject({ title: "Countries", status: "recording" });
    expect(review.agenda.map((item) => [item.kind, item.text, item.body, item.isOwn])).toEqual([
      ["topic", "Where I want to travel", null, true],
      ["reading", "Peru", "Peru is a country in South America.", false],
    ]);
    expect(await tutor.status(`/api/lessons/${id}`, "DELETE")).toBe(409);
    expect((await tutor.call<{ id: string }>("/api/lessons", "POST")).id).not.toBe(id);
  });

  it("deletes a plan that will not happen", async () => {
    const { tutor, student } = await pair();
    const { id } = await tutor.call<{ id: string }>("/api/lessons/plan", "POST", {});
    await tutor.call(`/api/lessons/${id}`, "PATCH", { title: "Job interviews" });
    await tutor.call(`/api/lessons/${id}`, "DELETE");
    expect(await student.call<LessonSummary[]>("/api/lessons")).toEqual([]);
  });
});

describe("lesson search", () => {
  it("finds what was said, the notes and the agendas in the pair's own lessons", async () => {
    const { tutor, student } = await pair();
    const { lessonId, lineIds } = await recordedLesson(tutor, student);
    await tutor.call(`/api/lessons/${lessonId}/annotations`, "POST", {
      lineId: lineIds[1],
      type: "word-choice",
      note: "Name the place.",
      correction: "I went to the city library_100% yesterday.",
    });
    await tutor.call(`/api/lessons/${lessonId}/agenda`, "POST", {
      kind: "topic",
      text: "The library in Lima",
    });
    const others = await pair();
    await recordedLesson(others.tutor, others.student);

    const hits = await student.call<SearchHit[]>("/api/search?q=LIBRARY");
    expect(hits.map((hit) => [hit.kind, hit.lessonId, hit.lineId, hit.text]).toSorted()).toEqual(
      [
        ["agenda", lessonId, null, "The library in Lima"],
        ["line", lessonId, lineIds[1], "I went to the library yesterday."],
        ["note", lessonId, lineIds[1], "I went to the city library_100% yesterday."],
      ].toSorted(),
    );
    // % and _ match themselves, not any text.
    expect(await student.call<SearchHit[]>("/api/search?q=y_y")).toEqual([]);
    expect(await student.call<SearchHit[]>("/api/search?q=0%25 y")).toHaveLength(1);
    expect(await student.call<SearchHit[]>("/api/search?q=%25%25")).toEqual([]);
    expect(await student.status("/api/search?q=a")).toBe(400);
  });
});
