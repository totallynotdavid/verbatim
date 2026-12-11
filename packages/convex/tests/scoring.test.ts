import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { runToken } from "../convex/model/scoring";
import { type Backend, backend, LINE_TEXT, seedLesson } from "./backend";

// The rules come from docs/scoring.md.

const SECRET = "test-callback-secret";

type Seed = Awaited<ReturnType<typeof seedLesson>>;
type RunStatus = "queued" | "transcribing" | "scoring" | "complete" | "failed";

beforeEach(() => {
	vi.stubEnv("SCORING_CALLBACK_SECRET", SECRET);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

async function insertRun(t: Backend, seed: Seed, status: RunStatus) {
	return t.run((ctx) =>
		ctx.db.insert("pronunciationRuns", {
			sessionId: seed.session,
			requestedBy: seed.tutor,
			requestedAt: 0,
			status,
		}),
	);
}

async function workerUrl(
	path: string,
	purpose: "audio" | "callback",
	runId: string,
) {
	return `${path}?run=${runId}&token=${await runToken(purpose, runId, SECRET)}`;
}

describe("worker authorization", () => {
	const cases: {
		name: string;
		status: number;
		request: (runId: Id<"pronunciationRuns">) => Promise<[string, RequestInit?]>;
		secret?: string;
		runStatus?: RunStatus;
	}[] = [
		{
			name: "secret unset",
			secret: "",
			status: 503,
			request: async (runId) => [await workerUrl("/scoring/audio", "audio", runId)],
		},
		{
			name: "no token",
			status: 401,
			request: async (runId) => [`/scoring/audio?run=${runId}`],
		},
		{
			name: "token for another run",
			status: 401,
			request: async (runId) => [
				(await workerUrl("/scoring/audio", "audio", "other")).replace(
					"run=other",
					`run=${runId}`,
				),
			],
		},
		{
			name: "audio token on the callback",
			status: 401,
			request: async (runId) => [
				(await workerUrl("/scoring/audio", "audio", runId)).replace(
					"/scoring/audio",
					"/scoring/whisperx",
				),
				{ method: "POST", body: "{}" },
			],
		},
		{
			name: "valid token, unknown run",
			status: 404,
			request: async () => [await workerUrl("/scoring/audio", "audio", "unknown")],
		},
		{
			name: "audio of a finished run",
			runStatus: "complete",
			status: 404,
			request: async (runId) => [await workerUrl("/scoring/audio", "audio", runId)],
		},
		{
			name: "audio of an active run",
			runStatus: "transcribing",
			status: 200,
			request: async (runId) => [await workerUrl("/scoring/audio", "audio", runId)],
		},
	];

	test.each(cases)(
		"$name returns $status",
		async ({ secret, runStatus, request, status }) => {
			if (secret !== undefined) vi.stubEnv("SCORING_CALLBACK_SECRET", secret);
			const t = backend();
			const seed = await seedLesson(t);
			const runId = await insertRun(t, seed, runStatus ?? "queued");
			const [path, init] = await request(runId);
			const response = await t.fetch(path, init);
			expect(response.status).toBe(status);
			if (status === 200) {
				expect(response.headers.get("Cache-Control")).toBe("private, no-store");
				expect(await response.text()).toBe("lesson audio");
			}
		},
	);
});

type Word = { word: string; start?: number; score?: number };

/** Delivers a WhisperX result to the callback and waits for the drafts. */
async function deliver(t: Backend, runId: string, words: Word[]) {
	const response = await t.fetch(
		await workerUrl("/scoring/whisperx", "callback", runId),
		{
			method: "POST",
			body: JSON.stringify({
				status: "succeeded",
				output: { segments: [{ words }] },
			}),
		},
	);
	expect(response.status).toBe(200);
	await t.finishAllScheduledFunctions(vi.runAllTimers);
}

async function drafts(t: Backend, runId: Id<"pronunciationRuns">) {
	return t.run((ctx) =>
		ctx.db
			.query("pronunciationSuggestions")
			.withIndex("runId", (q) => q.eq("runId", runId))
			.collect(),
	);
}

describe("suggestions from a WhisperX result", () => {
	const AUDIO_OFFSET_MS = 2_000;
	const STUDENT_LINE_2 = "Basically we scale horizontally";
	const at = (sessionMs: number) => (sessionMs - AUDIO_OFFSET_MS) / 1000;

	async function lesson(t: Backend) {
		const seed = await seedLesson(t);
		const lines = await t.run(async (ctx) => {
			await ctx.db.patch(seed.session, { audioOffsetMs: AUDIO_OFFSET_MS });
			const tutorLine = await ctx.db.insert("transcriptLines", {
				sessionId: seed.session,
				speakerId: seed.tutor,
				text: "What do you mean by that",
				startMs: 20_000,
				endMs: 22_000,
				order: 1,
			});
			const studentLine2 = await ctx.db.insert("transcriptLines", {
				sessionId: seed.session,
				speakerId: seed.student,
				text: STUDENT_LINE_2,
				startMs: 40_000,
				endMs: 44_000,
				order: 2,
			});
			return { tutorLine, studentLine2 };
		});
		return { ...seed, ...lines };
	}

	test("keeps unclear student words and anchors them to the caption", async () => {
		vi.useFakeTimers();
		const t = backend();
		const s = await lesson(t);
		const runId = await insertRun(t, s, "transcribing");

		const words: (Word & { expect: string })[] = [
			{ expect: "anchored", word: "quite,", start: at(11_000), score: 0.1 },
			{ expect: "skipped: already has a note", word: "architecture", start: at(10_500), score: 0.05 },
			{ expect: "skipped: at the threshold", word: "good", start: at(12_000), score: 0.35 },
			{ expect: "skipped: too short", word: "I", start: at(10_000), score: 0.01 },
			{ expect: "skipped: no score", word: "think", start: at(10_200) },
			{ expect: "skipped: tutor's line", word: "mean", start: at(20_500), score: 0.02 },
			{ expect: "skipped: no line nearby", word: "scale", start: at(32_000), score: 0.02 },
			{ expect: "anchored within 1.5 s before a line", word: "horizontally", start: at(38_600), score: 0.2 },
			{ expect: "line-level: not in the caption", word: "basicly", start: at(40_500), score: 0.3 },
		];
		await deliver(t, runId, words);

		const saved = await drafts(t, runId);
		const summary = saved
			.map((d) => ({
				line: d.transcriptLineId,
				span: d.charStart === undefined ? null : [d.charStart, d.charEnd],
				confidence: d.confidence,
				status: d.status,
			}))
			.sort((a, b) => (a.confidence ?? 0) - (b.confidence ?? 0));
		const quite = LINE_TEXT.indexOf("quite");
		const horizontally = STUDENT_LINE_2.indexOf("horizontally");
		expect(summary).toEqual([
			{ line: s.line, span: [quite, quite + 5], confidence: 0.1, status: "pending" },
			{
				line: s.studentLine2,
				span: [horizontally, horizontally + "horizontally".length],
				confidence: 0.2,
				status: "pending",
			},
			{ line: s.studentLine2, span: null, confidence: 0.3, status: "pending" },
		]);

		const run = await t.run((ctx) => ctx.db.get(runId));
		expect(run).toMatchObject({
			status: "complete",
			wordsRead: words.length,
			suggestionsCreated: 3,
		});
	});

	test("keeps the 40 lowest scores", async () => {
		vi.useFakeTimers();
		const t = backend();
		const s = await lesson(t);
		const tokens = Array.from({ length: 41 }, (_, i) => `word${i + 1}`);
		const line = await t.run((ctx) =>
			ctx.db.insert("transcriptLines", {
				sessionId: s.session,
				speakerId: s.student,
				text: tokens.join(" "),
				startMs: 50_000,
				endMs: 58_000,
				order: 3,
			}),
		);
		const runId = await insertRun(t, s, "transcribing");
		// Delivered highest score first, so the cap must rank, not truncate.
		await deliver(
			t,
			runId,
			tokens
				.map((word, i) => ({ word, start: at(51_000), score: (i + 1) / 1000 }))
				.reverse(),
		);

		const saved = await drafts(t, runId);
		expect(saved).toHaveLength(40);
		expect(saved.every((d) => d.transcriptLineId === line)).toBe(true);
		expect(saved.map((d) => d.confidence)).not.toContain(0.041);
	});

	test("a second run skips spans the first run proposed", async () => {
		vi.useFakeTimers();
		const t = backend();
		const s = await lesson(t);
		const words = [{ word: "quite", start: at(11_000), score: 0.1 }];

		const first = await insertRun(t, s, "transcribing");
		await deliver(t, first, words);
		const [draft] = await drafts(t, first);
		await t.run((ctx) => ctx.db.patch(draft!._id, { status: "dismissed" }));
		const second = await insertRun(t, s, "transcribing");
		await deliver(t, second, words);

		expect(await drafts(t, first)).toHaveLength(1);
		expect(await drafts(t, second)).toHaveLength(0);
	});

	test("a repeated delivery is acknowledged and ignored", async () => {
		vi.useFakeTimers();
		const t = backend();
		const s = await lesson(t);
		const runId = await insertRun(t, s, "transcribing");
		const words = [{ word: "quite", start: at(11_000), score: 0.1 }];
		await deliver(t, runId, words);
		await deliver(t, runId, [{ word: "horizontally", start: at(41_000), score: 0.1 }]);

		expect(await drafts(t, runId)).toHaveLength(1);
	});
});
