import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, vi } from "vitest";

const TABLES = [
  "practice_takes",
  "suggestions",
  "runs",
  "retry_scores",
  "retries",
  "cards",
  "annotations",
  "segments",
  "questions",
  "lines",
  "lessons",
  "api_tokens",
  "login_attempts",
  "users",
];

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.MIGRATIONS);
});

/** Every test starts from an empty database and a fixed clock. */
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T15:00:00Z"));
  await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
