/** SM-2 spaced repetition. A card's state changes only through a grade. */

export const DAY_MS = 86_400_000;
export const INITIAL_EASE = 2.5;
/** Below this, intervals stop growing usefully. */
export const MIN_EASE = 1.3;
/** SM-2 grades 0-2 are failures, 3-5 are passes. */
export const PASS_GRADE = 3;

export type Grade = 0 | 1 | 2 | 3 | 4 | 5;

export type SchedulingState = {
  /** Days between the last review and the next one. 0 for a new card. */
  interval: number;
  ease: number;
  /** Consecutive passes. A failure resets it. */
  repetitions: number;
  lapses: number;
};

export type ScheduledState = SchedulingState & { dueAt: number };

/** A new card is due at once, so a fresh note is reviewable the same day. */
export const newCardState = (now: number): ScheduledState => ({
  dueAt: now,
  interval: 0,
  ease: INITIAL_EASE,
  repetitions: 0,
  lapses: 0,
});

export function applyReview(state: SchedulingState, grade: Grade, now: number): ScheduledState {
  const passed = grade >= PASS_GRADE;
  let interval = 1;
  if (passed && state.repetitions === 1) interval = 6;
  // A never-scheduled card has interval 0; the multiplier needs a base of 1.
  else if (passed && state.repetitions > 1) interval = Math.round(Math.max(state.interval, 1) * state.ease);
  const miss = 5 - grade;
  return {
    dueAt: now + interval * DAY_MS,
    interval,
    ease: Math.max(MIN_EASE, state.ease + 0.1 - miss * (0.08 + miss * 0.02)),
    repetitions: passed ? state.repetitions + 1 : 0,
    lapses: passed ? state.lapses : state.lapses + 1,
  };
}
