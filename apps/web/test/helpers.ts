import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { vi } from "vitest";
import worker from "../src/worker/index";
import type { Job } from "../src/worker/jobs";
import { SESSION_COOKIE, sessionCookieValue } from "../src/worker/session-cookie";

/**
 * Runs one job through the Worker's queue handler. Tests send jobs to a queue
 * nothing consumes (vitest.config.ts), so this is the only consumer.
 */
export async function runJob(job: Job, attempts = 1): Promise<{ acked: boolean; retryDelay?: number }> {
  const batch = createMessageBatch<Job>("verbatim-jobs", [
    { id: "m1", timestamp: Date.now(), attempts, body: job },
  ]);
  // getQueueResult drops the retry options, so the delay is read from the call itself.
  const retry = vi.spyOn(batch.messages[0]!, "retry");
  const ctx = createExecutionContext();
  await worker.queue(batch, env);
  const result = await getQueueResult(batch, ctx);
  return { acked: result.explicitAcks.includes("m1"), retryDelay: retry.mock.calls[0]?.[0]?.delaySeconds };
}

export const ORIGIN = "https://verbatim.test";

type Init = {
  method?: string;
  json?: unknown;
  cookie?: string;
  bearer?: string;
  /** The client address Cloudflare reports. */
  address?: string;
  /** A raw body, sent with its type and a Content-Length. */
  raw?: { body: Uint8Array; type: string };
  headers?: Record<string, string>;
};

export function send(path: string, init: Init = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("Cookie", init.cookie);
  if (init.bearer) headers.set("Authorization", `Bearer ${init.bearer}`);
  if (init.address) headers.set("CF-Connecting-IP", init.address);
  if (init.json !== undefined) headers.set("Content-Type", "application/json");
  if (init.raw) {
    headers.set("Content-Type", init.raw.type);
    headers.set("Content-Length", String(init.raw.body.byteLength));
  }
  const body = init.raw ? init.raw.body : init.json !== undefined ? JSON.stringify(init.json) : undefined;
  return exports.default.fetch(
    new Request(`${ORIGIN}${path}`, { method: init.method ?? "GET", headers, body, redirect: "manual" }),
  );
}

/** The session cookie of a user, forged with the test secret. The Google callback is tested on its own. */
export async function signIn(userId: string, version = 0): Promise<string> {
  return `${SESSION_COOKIE}=${await sessionCookieValue(env.SESSION_SECRET, userId, version)}`;
}

export type Client = ReturnType<typeof clientFor>;

/** A signed-in user. `call` throws on a refusal; `status` is for the calls that must fail. */
export function clientFor(id: string, cookie: string) {
  const call = async <T>(path: string, method = "GET", json?: unknown): Promise<T> => {
    const res = await send(path, { method, json, cookie });
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  };
  return {
    id,
    cookie,
    call,
    status: async (path: string, method = "GET", json?: unknown) =>
      (await send(path, { method, json, cookie })).status,
    send: (path: string, init: Init = {}) => send(path, { ...init, cookie }),
  };
}

let people = 0;

/** A user as a first Google sign-in makes them, signed in. */
export async function signUp(name = `Person ${++people}`): Promise<Client> {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users (id, email, name) VALUES (?, ?, ?)")
    .bind(id, `${id}@example.com`, name)
    .run();
  return clientFor(id, await signIn(id));
}

/** A tutor and a student paired through an invite, both consenting to recording. */
export async function pair(): Promise<{ tutor: Client; student: Client }> {
  const tutor = await signUp("Tina Tutor");
  const student = await signUp("Sam Student");
  await tutor.call("/api/me/role", "POST", { role: "tutor" });
  await student.call("/api/me/role", "POST", { role: "student" });
  const { code } = await tutor.call<{ code: string }>("/api/invite", "POST");
  await student.call("/api/invite/accept", "POST", { code });
  await tutor.call("/api/me/consent", "POST", { consent: "yes" });
  await student.call("/api/me/consent", "POST", { consent: "yes" });
  return { tutor, student };
}

export const audioBytes = (size: number) => new Uint8Array(size).map((_, i) => i % 251);

/**
 * A finished lesson with three caption lines and a recording. The student says
 * the second line, which runs from 2 to 4 seconds into the call.
 */
export async function recordedLesson(
  tutor: Client,
  student: Client,
): Promise<{ lessonId: string; lineIds: string[] }> {
  const { id: lessonId } = await tutor.call<{ id: string }>("/api/lessons", "POST");
  await tutor.call(`/api/lessons/${lessonId}/lines`, "POST", {
    lines: [
      { order: 0, text: "Tell me about your week.", startMs: 0, endMs: 2000, speakerLabel: "Tina Tutor" },
      {
        order: 1,
        text: "I went to the library yesterday.",
        startMs: 2000,
        endMs: 4000,
        speakerLabel: "Sam Student",
      },
      { order: 2, text: "What did you read?", startMs: 4000, endMs: 6000, speakerLabel: "Tina Tutor" },
    ],
  });
  await tutor.call(`/api/lessons/${lessonId}/finish`, "POST");
  const res = await tutor.send(`/api/lessons/${lessonId}/audio?durationMs=6000`, {
    method: "PUT",
    raw: { body: audioBytes(4096), type: "audio/webm" },
  });
  if (!res.ok) throw new Error(`audio upload -> ${res.status} ${await res.text()}`);
  const review = await student.call<{ lines: { id: string; order: number }[] }>(`/api/lessons/${lessonId}`);
  const lineIds = review.lines.toSorted((a, b) => a.order - b.order).map((line) => line.id);
  return { lessonId, lineIds };
}
