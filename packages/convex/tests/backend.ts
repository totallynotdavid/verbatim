import { convexTest } from "convex-test";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.*s");

export function backend() {
	return convexTest(schema, modules);
}

export type Backend = ReturnType<typeof backend>;

/** Signs in the way Convex Auth does: the JWT subject is `userId|sessionId`. */
export function as(t: Backend, userId: Id<"users">) {
	return t.withIdentity({ subject: `${userId}|test-session` });
}

export const LINE_TEXT = "I think the architecture is quite good";

/**
 * A paired tutor and student who both consent, a tutor from outside the pair,
 * and one finished lesson with stored audio, one student line, one tutor note
 * on "architecture" and its review card.
 */
export async function seedLesson(t: Backend) {
	return t.run(async (ctx) => {
		const tutor = await ctx.db.insert("users", {
			name: "Tutor",
			role: "tutor",
			standingConsent: true,
		});
		const student = await ctx.db.insert("users", {
			name: "Student",
			role: "student",
			standingConsent: true,
			pairedWithUserId: tutor,
		});
		await ctx.db.patch(tutor, { pairedWithUserId: student });
		const outsider = await ctx.db.insert("users", {
			name: "Outsider",
			role: "tutor",
			standingConsent: true,
		});

		const audio = await ctx.storage.store(
			new Blob(["lesson audio"], { type: "audio/webm" }),
		);
		const session = await ctx.db.insert("lessonSessions", {
			tutorId: tutor,
			studentId: student,
			startedAt: 0,
			endedAt: 60_000,
			status: "ready",
			audioStorageId: audio,
			audioOffsetMs: 0,
			consentTutor: true,
			consentStudent: true,
		});
		const line = await ctx.db.insert("transcriptLines", {
			sessionId: session,
			speakerId: student,
			text: LINE_TEXT,
			startMs: 10_000,
			endMs: 14_000,
			order: 0,
		});
		const note = await ctx.db.insert("annotations", {
			sessionId: session,
			transcriptLineId: line,
			type: "pronunciation",
			note: "Stress the first syllable",
			charStart: LINE_TEXT.indexOf("architecture"),
			charEnd: LINE_TEXT.indexOf("architecture") + "architecture".length,
			authorId: tutor,
			createdAt: 0,
			source: "tutor",
		});
		const card = await ctx.db.insert("reviewCards", {
			sessionId: session,
			sourceAnnotationId: note,
			studentId: student,
			dueAt: 0,
			interval: 0,
			ease: 2.5,
			repetitions: 0,
			lapses: 0,
		});
		return { tutor, student, outsider, session, line, note, card };
	});
}
