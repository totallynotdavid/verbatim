import { describe, expect, test } from "vitest";
import {
	applyReview,
	DAY_MS,
	type Grade,
	newCardState,
	type SchedulingState,
} from "../convex/model/scheduling";

const NOW = Date.UTC(2026, 0, 1);

const fresh: SchedulingState = {
	interval: 0,
	ease: 2.5,
	repetitions: 0,
	lapses: 0,
};

// Expected values follow docs/study-loop.md, which states SM-2.
const cases: {
	name: string;
	state: SchedulingState;
	grade: Grade;
	expected: SchedulingState;
}[] = [
	{
		name: "first pass schedules one day",
		state: fresh,
		grade: 4,
		expected: { interval: 1, ease: 2.5, repetitions: 1, lapses: 0 },
	},
	{
		name: "second pass schedules six days",
		state: { interval: 1, ease: 2.5, repetitions: 1, lapses: 0 },
		grade: 4,
		expected: { interval: 6, ease: 2.5, repetitions: 2, lapses: 0 },
	},
	{
		name: "later passes multiply the interval by ease",
		state: { interval: 6, ease: 2.5, repetitions: 2, lapses: 0 },
		grade: 4,
		expected: { interval: 15, ease: 2.5, repetitions: 3, lapses: 0 },
	},
	{
		name: "the multiplied interval is rounded and uses the old ease",
		state: { interval: 15, ease: 2.36, repetitions: 3, lapses: 0 },
		grade: 3,
		expected: { interval: 35, ease: 2.22, repetitions: 4, lapses: 0 },
	},
	{
		name: "easy raises ease by 0.10",
		state: fresh,
		grade: 5,
		expected: { interval: 1, ease: 2.6, repetitions: 1, lapses: 0 },
	},
	{
		name: "a failure resets to one day and counts a lapse",
		state: { interval: 15, ease: 2.5, repetitions: 3, lapses: 1 },
		grade: 2,
		expected: { interval: 1, ease: 2.18, repetitions: 0, lapses: 2 },
	},
	{
		name: "ease never drops below 1.3",
		state: { interval: 1, ease: 1.4, repetitions: 0, lapses: 4 },
		grade: 0,
		expected: { interval: 1, ease: 1.3, repetitions: 0, lapses: 5 },
	},
];

describe("applyReview", () => {
	test.each(cases)("$name", ({ state, grade, expected }) => {
		const next = applyReview(state, grade, NOW);
		expect(next).toMatchObject({
			interval: expected.interval,
			repetitions: expected.repetitions,
			lapses: expected.lapses,
		});
		expect(next.ease).toBeCloseTo(expected.ease, 10);
		expect(next.dueAt).toBe(NOW + expected.interval * DAY_MS);
	});
});

test("a new card is due at creation with ease 2.5", () => {
	expect(newCardState(NOW)).toEqual({ ...fresh, dueAt: NOW });
});
