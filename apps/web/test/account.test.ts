import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AccountExport, Me, Review, ReviewQueue } from "@verbatim/contract";
import { connect } from "../src/worker/db/client";
import { findOrCreateUser } from "../src/worker/users";
import { audioBytes, pair, recordedLesson, type Client } from "./helpers";

/** A recorded lesson with a tutor's note, which gives the student a card. */
async function notedLesson(tutor: Client, student: Client) {
  const { lessonId, lineIds } = await recordedLesson(tutor, student);
  const { id: noteId } = await tutor.call<{ id: string }>(`/api/lessons/${lessonId}/annotations`, "POST", {
    lineId: lineIds[1],
    type: "pronunciation",
    note: "Stress the first syllable of library.",
  });
  const cardId = (await student.call<ReviewQueue>("/api/cards/due")).due[0]!.id;
  return { lessonId, lineIds, noteId, cardId };
}

const upload = (client: Client, path: string) =>
  client.send(path, { method: "POST", raw: { body: audioBytes(512), type: "audio/webm;codecs=opus" } });

const idOf = async (res: Response) => {
  if (res.status !== 201) throw new Error(`upload -> ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
};

const lessonRow = (id: string) =>
  env.DB.prepare("SELECT audio_key FROM lessons WHERE id = ?").bind(id).first<{ audio_key: string }>();

describe("leaving a partner", () => {
  it("freezes past lessons for both, deletes the plans and frees both to pair again", async () => {
    const { tutor, student } = await pair();
    const { lessonId, lineIds, noteId, cardId } = await notedLesson(tutor, student);
    const { id: planId } = await tutor.call<{ id: string }>("/api/lessons/plan", "POST", {});
    const { id: itemId } = await tutor.call<{ id: string }>(`/api/lessons/${planId}/agenda`, "POST", {
      kind: "topic",
      text: "Holidays",
    });
    const takeId = await idOf(await upload(student, `/api/agenda/${itemId}/takes?durationMs=3000`));

    await student.call("/api/me/partner/leave", "POST");
    expect(await student.status("/api/me/partner/leave", "POST")).toBe(400);

    const me = await tutor.call<Me>("/api/me");
    expect(me).toMatchObject({ partner: null, recordingConsent: null, hasLessons: true, role: "tutor" });

    const review = await tutor.call<Review>(`/api/lessons/${lessonId}`);
    expect(review.lesson.readOnly).toBe(true);
    expect(review.annotations).toEqual([expect.objectContaining({ id: noteId, isOwn: false })]);
    expect(await tutor.status(`/api/annotations/${noteId}`, "PATCH", { note: "changed" })).toBe(403);
    expect(
      await tutor.status(`/api/lessons/${lessonId}/annotations`, "POST", {
        lineId: lineIds[0],
        type: "filler",
        note: "x",
      }),
    ).toBe(403);
    expect(await tutor.status(`/api/lessons/${lessonId}/agenda`, "POST", { kind: "topic", text: "x" })).toBe(
      403,
    );
    expect(await student.status(`/api/cards/${cardId}/grade`, "POST", { grade: 4 })).toBe(200);

    expect(await tutor.status(`/api/lessons/${planId}`)).toBe(404);
    expect(await env.AUDIO.get(`practice/${takeId}`)).toBeNull();

    // A new pairing does not reopen the old lesson.
    const { code } = await tutor.call<{ code: string }>("/api/invite", "POST");
    await student.call("/api/invite/accept", "POST", { code });
    expect((await student.call<Me>("/api/me")).partner?.id).toBe(tutor.id);
    expect((await tutor.call<Review>(`/api/lessons/${lessonId}`)).lesson.readOnly).toBe(false);
  });
});

describe("deleting an account", () => {
  it("removes the person's own study, leaves shared lessons to the partner, and frees the email", async () => {
    const { tutor, student } = await pair();
    const { lessonId, cardId } = await notedLesson(tutor, student);
    const retryId = await idOf(await upload(student, `/api/cards/${cardId}/retries?durationMs=3000`));

    const exported = await student.send("/api/me/export");
    expect(exported.headers.get("Content-Disposition")).toMatch(/^attachment; filename="verbatim-.+\.json"$/);
    const data = (await exported.json()) as AccountExport;
    expect(data.account).toMatchObject({ name: "Sam Student", role: "student" });
    expect(data.lessons).toEqual([
      expect.objectContaining({
        tutorName: "Tina Tutor",
        lines: expect.arrayContaining([
          expect.objectContaining({ text: "I went to the library yesterday." }),
        ]),
        notes: [
          expect.objectContaining({ note: "Stress the first syllable of library.", author: "Tina Tutor" }),
        ],
      }),
    ]);
    expect(data.cards).toHaveLength(1);
    expect(data.takes).toEqual([expect.objectContaining({ kind: "retry", durationMs: 3000 })]);

    expect(await student.status("/api/me", "DELETE", { confirm: "someone@else.test" })).toBe(400);
    expect(
      await student.status("/api/me", "DELETE", { confirm: `  ${student.id.toUpperCase()}@EXAMPLE.COM ` }),
    ).toBe(204);
    expect(await student.status("/api/me")).toBe(401);

    const review = await tutor.call<Review>(`/api/lessons/${lessonId}`);
    expect(review.lesson).toMatchObject({ studentName: "Former student", readOnly: true });
    expect(review.lines).toHaveLength(3);
    expect(review.annotations).toHaveLength(1);
    expect(review.audio).not.toBeNull();
    const speakers = (await tutor.call<AccountExport>("/api/me/export")).lessons[0]?.lines.map(
      (l) => l.speaker,
    );
    expect(speakers).toContain("Former student");
    expect(speakers).not.toContain("Sam Student");
    expect((await tutor.call<Me>("/api/me")).partner).toBeNull();
    expect(await env.AUDIO.get(`retries/${retryId}`)).toBeNull();
    const cards = await env.DB.prepare("SELECT count(*) AS n FROM cards WHERE student_id = ?")
      .bind(student.id)
      .first<{ n: number }>();
    expect(cards?.n).toBe(0);

    const fresh = await findOrCreateUser(connect(env), {
      email: `${student.id}@example.com`,
      name: "Sam Again",
      picture: null,
    });
    expect(fresh.id).not.toBe(student.id);

    // The lesson goes once nobody is left to read it.
    const { audio_key: audioKey } = (await lessonRow(lessonId))!;
    await tutor.call("/api/me", "DELETE", { confirm: `${tutor.id}@example.com` });
    expect(await lessonRow(lessonId)).toBeNull();
    expect(await env.AUDIO.get(audioKey)).toBeNull();
  });
});

describe("profile", () => {
  it("renames the person within the name limit", async () => {
    const { student } = await pair();
    expect(await student.status("/api/me", "PATCH", { name: "   " })).toBe(400);
    expect(await student.status("/api/me", "PATCH", { name: "x".repeat(81) })).toBe(400);
    await student.call("/api/me", "PATCH", { name: "  Sam S.  " });
    expect((await student.call<Me>("/api/me")).name).toBe("Sam S.");
  });
});
