import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { as, type Backend, backend, seedLesson } from "./backend";

// The rules come from docs/auth.md.

type Seed = Awaited<ReturnType<typeof seedLesson>>;

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

async function suggestion(t: Backend, seed: Seed) {
	return t.run(async (ctx) => {
		const runId = await ctx.db.insert("pronunciationRuns", {
			sessionId: seed.session,
			requestedBy: seed.tutor,
			requestedAt: 0,
			status: "complete",
		});
		return ctx.db.insert("pronunciationSuggestions", {
			sessionId: seed.session,
			runId,
			transcriptLineId: seed.line,
			worker: "whisperx",
			note: "Check how you said “quite”.",
			charStart: 28,
			charEnd: 33,
			confidence: 0.1,
			status: "pending",
			createdAt: 0,
		});
	});
}

async function retryBy(t: Backend, seed: Seed, recorder: Seed["student"]) {
	return t.run(async (ctx) =>
		ctx.db.insert("retryRecordings", {
			reviewCardId: seed.card,
			annotationId: seed.note,
			storageId: await ctx.storage.store(new Blob(["take"])),
			recordedBy: recorder,
			durationMs: 1000,
			createdAt: 0,
		}),
	);
}

const refusals: {
	name: string;
	call: (t: Backend, seed: Seed) => Promise<unknown>;
	error: RegExp;
}[] = [
	{
		name: "a role is set only once",
		call: (t, s) => as(t, s.tutor).mutation(api.users.setRole, { role: "student" }),
		error: /already set/,
	},
	{
		name: "an outsider cannot read the lesson",
		call: (t, s) =>
			as(t, s.outsider).query(api.lessonSessions.getReview, {
				sessionId: s.session,
			}),
		error: /belongs to someone else/,
	},
	{
		name: "an outsider cannot write a note",
		call: (t, s) =>
			as(t, s.outsider).mutation(api.annotations.create, {
				sessionId: s.session,
				transcriptLineId: s.line,
				type: "grammar",
				note: "x",
			}),
		error: /belongs to someone else/,
	},
	{
		name: "the student cannot edit the tutor's note",
		call: (t, s) =>
			as(t, s.student).mutation(api.annotations.update, {
				annotationId: s.note,
				note: "changed",
			}),
		error: /written by someone else/,
	},
	{
		name: "the student cannot delete the tutor's note",
		call: (t, s) =>
			as(t, s.student).mutation(api.annotations.remove, {
				annotationId: s.note,
			}),
		error: /written by someone else/,
	},
	{
		name: "an outsider cannot grade the student's card",
		call: (t, s) =>
			as(t, s.outsider).mutation(api.reviewCards.grade, {
				reviewCardId: s.card,
				grade: 4,
			}),
		error: /belongs to someone else/,
	},
	{
		name: "the student cannot start an analysis",
		call: (t, s) =>
			as(t, s.student).mutation(api.scoring.start, { sessionId: s.session }),
		error: /Only the tutor/,
	},
	{
		name: "an outsider tutor cannot start an analysis",
		call: (t, s) =>
			as(t, s.outsider).mutation(api.scoring.start, { sessionId: s.session }),
		error: /belongs to someone else/,
	},
	{
		name: "the student cannot confirm a suggestion",
		call: async (t, s) =>
			as(t, s.student).mutation(api.scoring.confirmSuggestion, {
				suggestionId: await suggestion(t, s),
			}),
		error: /Only the tutor/,
	},
	{
		name: "the student cannot write interview questions",
		call: (t, s) =>
			as(t, s.student).mutation(api.interviewQuestions.create, {
				topic: "behavioral",
				difficulty: "easy",
				prompt: "Tell me about a hard bug.",
			}),
		error: /Only the tutor/,
	},
	{
		name: "only the recorder deletes a retry take",
		call: async (t, s) =>
			as(t, s.tutor).mutation(api.retryRecordings.remove, {
				retryRecordingId: await retryBy(t, s, s.student),
			}),
		error: /recorded by someone else/,
	},
];

describe("refused calls", () => {
	test.each(refusals)("$name", async ({ call, error }) => {
		const t = backend();
		const seed = await seedLesson(t);
		await expect(call(t, seed)).rejects.toThrow(error);
	});
});

describe("allowed calls", () => {
	test("both members read the lesson and the student writes a note with a card", async () => {
		const t = backend();
		const s = await seedLesson(t);
		const review = await as(t, s.student).query(api.lessonSessions.getReview, {
			sessionId: s.session,
		});
		expect(review).not.toBeNull();
		await expect(
			as(t, s.tutor).query(api.lessonSessions.getReview, { sessionId: s.session }),
		).resolves.not.toBeNull();

		const noteId = await as(t, s.student).mutation(api.annotations.create, {
			sessionId: s.session,
			transcriptLineId: s.line,
			type: "grammar",
			note: "I said 'quite good' but meant 'very good'",
		});
		const cards = await t.run((ctx) =>
			ctx.db
				.query("reviewCards")
				.withIndex("sourceAnnotationId", (q) => q.eq("sourceAnnotationId", noteId))
				.collect(),
		);
		expect(cards).toHaveLength(1);
		expect(cards[0]).toMatchObject({ studentId: s.student, interval: 0 });
	});

	test("the author edits and deletes a note, and its card goes with it", async () => {
		const t = backend();
		const s = await seedLesson(t);
		await as(t, s.tutor).mutation(api.annotations.update, {
			annotationId: s.note,
			note: "Stress ARCH",
		});
		await as(t, s.tutor).mutation(api.annotations.remove, { annotationId: s.note });
		const left = await t.run(async (ctx) => ({
			note: await ctx.db.get(s.note),
			card: await ctx.db.get(s.card),
		}));
		expect(left).toEqual({ note: null, card: null });
	});

	test("the tutor confirms a suggestion into an auto note with a review card", async () => {
		const t = backend();
		const s = await seedLesson(t);
		const suggestionId = await suggestion(t, s);
		const noteId = await as(t, s.tutor).mutation(api.scoring.confirmSuggestion, {
			suggestionId,
		});
		const state = await t.run(async (ctx) => ({
			note: await ctx.db.get(noteId),
			suggestion: await ctx.db.get(suggestionId),
			cards: await ctx.db
				.query("reviewCards")
				.withIndex("sourceAnnotationId", (q) => q.eq("sourceAnnotationId", noteId))
				.collect(),
		}));
		expect(state.note).toMatchObject({
			source: "auto",
			authorId: s.tutor,
			type: "pronunciation",
			charStart: 28,
			charEnd: 33,
		});
		expect(state.suggestion).toMatchObject({ status: "confirmed", annotationId: noteId });
		expect(state.cards).toHaveLength(1);
	});

	test("the tutor starts one analysis of a finished lesson at a time", async () => {
		vi.useFakeTimers();
		const t = backend();
		const s = await seedLesson(t);
		const tutor = as(t, s.tutor);
		const runId = await tutor.mutation(api.scoring.start, { sessionId: s.session });
		const run = await t.run((ctx) => ctx.db.get(runId));
		expect(run).toMatchObject({ status: "queued", requestedBy: s.tutor });
		await expect(
			tutor.mutation(api.scoring.start, { sessionId: s.session }),
		).rejects.toThrow(/already running/);
	});

	test("a tutor writes the question bank, a student reads it, an anonymous caller sees none", async () => {
		const t = backend();
		const s = await seedLesson(t);
		await as(t, s.tutor).mutation(api.interviewQuestions.create, {
			topic: "behavioral",
			difficulty: "easy",
			prompt: "Tell me about a hard bug.",
		});
		const read = await as(t, s.student).query(api.interviewQuestions.list, {});
		expect(read.map((q) => q.prompt)).toEqual(["Tell me about a hard bug."]);
		expect(await t.query(api.interviewQuestions.list, {})).toEqual([]);
	});

	test("the student grades their card and it is rescheduled by SM-2", async () => {
		vi.useFakeTimers({ now: 1_000_000 });
		const t = backend();
		const s = await seedLesson(t);
		await as(t, s.student).mutation(api.reviewCards.grade, {
			reviewCardId: s.card,
			grade: 4,
		});
		const card = await t.run((ctx) => ctx.db.get(s.card));
		expect(card).toMatchObject({
			interval: 1,
			repetitions: 1,
			dueAt: 1_000_000 + 86_400_000,
			lastReviewedAt: 1_000_000,
			lastGrade: 4,
		});
	});
});

describe("pairing", () => {
	async function users(t: Backend) {
		return t.run(async (ctx) => ({
			tutor: await ctx.db.insert("users", { role: "tutor" }),
			otherTutor: await ctx.db.insert("users", { role: "tutor" }),
			student: await ctx.db.insert("users", { role: "student" }),
			otherStudent: await ctx.db.insert("users", { role: "student" }),
		}));
	}

	test("an invite pairs a tutor and a student once", async () => {
		const t = backend();
		const u = await users(t);
		const code = await as(t, u.tutor).mutation(api.users.createPairingInvite, {});

		await expect(
			as(t, u.tutor).mutation(api.users.acceptPairingInvite, { code }),
		).rejects.toThrow(/your own invite/);
		await expect(
			as(t, u.otherTutor).mutation(api.users.acceptPairingInvite, { code }),
		).rejects.toThrow(/one tutor and one student/);

		await as(t, u.student).mutation(api.users.acceptPairingInvite, {
			code: ` ${code.toLowerCase()} `,
		});
		const viewer = await as(t, u.tutor).query(api.users.viewer, {});
		expect(viewer?.partner?._id).toBe(u.student);
		expect(viewer?.pairingInviteCode).toBeNull();

		await expect(
			as(t, u.otherStudent).mutation(api.users.acceptPairingInvite, { code }),
		).rejects.toThrow(/Invalid or expired/);
	});
});

describe("starting a lesson", () => {
	test("needs standing consent from both and snapshots it", async () => {
		const t = backend();
		const s = await seedLesson(t);
		await as(t, s.student).mutation(api.users.setStandingConsent, { consent: false });
		await expect(
			as(t, s.tutor).mutation(api.lessonSessions.startSession, {}),
		).rejects.toThrow(/standing consent/);

		await as(t, s.student).mutation(api.users.setStandingConsent, { consent: true });
		const sessionId = await as(t, s.tutor).mutation(
			api.lessonSessions.startSession,
			{},
		);
		const session = await t.run((ctx) => ctx.db.get(sessionId));
		expect(session).toMatchObject({
			tutorId: s.tutor,
			studentId: s.student,
			status: "recording",
			consentTutor: true,
			consentStudent: true,
		});
	});
});

describe("GET /lessonAudio", () => {
	const SITE_URL = "https://verbatim.example";

	const cases: {
		name: string;
		caller: "anonymous" | "student" | "outsider";
		query: (s: Seed, noAudio: string) => string;
		status: number;
	}[] = [
		{ name: "missing id", caller: "student", query: () => "", status: 400 },
		{ name: "no sign-in", caller: "anonymous", query: (s) => s.session, status: 401 },
		{ name: "non-member", caller: "outsider", query: (s) => s.session, status: 403 },
		{ name: "unknown id", caller: "student", query: () => "nonsense", status: 404 },
		{
			name: "lesson without a recording",
			caller: "student",
			query: (_s, noAudio) => noAudio,
			status: 404,
		},
		{ name: "member", caller: "student", query: (s) => s.session, status: 200 },
	];

	test.each(cases)("$name returns $status", async ({ caller, query, status }) => {
		vi.stubEnv("SITE_URL", SITE_URL);
		const t = backend();
		const s = await seedLesson(t);
		const noAudio = await t.run((ctx) =>
			ctx.db.insert("lessonSessions", {
				tutorId: s.tutor,
				studentId: s.student,
				startedAt: 0,
				status: "incomplete",
				consentTutor: true,
				consentStudent: true,
			}),
		);
		const client = caller === "anonymous" ? t : as(t, s[caller]);
		const id = query(s, noAudio);
		const response = await client.fetch(
			id === "" ? "/lessonAudio" : `/lessonAudio?sessionId=${id}`,
		);

		expect(response.status).toBe(status);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE_URL);
		if (status === 200) {
			expect(response.headers.get("Cache-Control")).toBe("private, max-age=3600");
			expect(await response.text()).toBe("lesson audio");
		}
	});
});
