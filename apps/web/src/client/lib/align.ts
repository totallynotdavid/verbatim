/** A word of a text: its comparison key and where it sits in the text. */
export type Word = { key: string; start: number; end: number };

/** Pairs one word of `a` with one of `b`; null on one side is a gap. */
export type Pair = { a: number | null; b: number | null };

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;

const MATCH = 2;
const MISMATCH = -1;
const GAP = -1;

const DIAGONAL = 0;
const UP = 1;
const LEFT = 2;

/** Splits text into words, ignoring case, punctuation and the kind of apostrophe. */
export function words(text: string): Word[] {
  return [...text.matchAll(WORD)].map((match) => ({
    key: match[0].toLowerCase().replaceAll("’", "'"),
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/**
 * Aligns two word sequences (Needleman-Wunsch: match +2, mismatch and gap -1).
 * "global" aligns both from end to end. "fit" places all of `a` somewhere
 * inside `b`: words of `b` before and after that stretch cost nothing.
 * Every index of both sides appears in exactly one pair, in order.
 */
export function align(a: readonly string[], b: readonly string[], mode: "global" | "fit" = "global"): Pair[] {
  const width = b.length + 1;
  const score = new Int32Array((a.length + 1) * width);
  const move = new Uint8Array((a.length + 1) * width);
  for (let i = 1; i <= a.length; i++) {
    score[i * width] = i * GAP;
    move[i * width] = UP;
  }
  for (let j = 1; j <= b.length; j++) {
    score[j] = mode === "fit" ? 0 : j * GAP;
    move[j] = LEFT;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const here = i * width + j;
      const diagonal = score[here - width - 1]! + (a[i - 1] === b[j - 1] ? MATCH : MISMATCH);
      const up = score[here - width]! + GAP;
      const left = score[here - 1]! + GAP;
      const best = Math.max(diagonal, up, left);
      score[here] = best;
      move[here] = best === diagonal ? DIAGONAL : best === up ? UP : LEFT;
    }
  }

  let j = b.length;
  if (mode === "fit") {
    const last = a.length * width;
    for (let k = b.length - 1; k >= 0; k--) if (score[last + k]! > score[last + j]!) j = k;
  }
  const pairs: Pair[] = [];
  for (let k = b.length - 1; k >= j; k--) pairs.push({ a: null, b: k });
  let i = a.length;
  while (i > 0 || j > 0) {
    const step = move[i * width + j];
    if (step === DIAGONAL) pairs.push({ a: --i, b: --j });
    else if (step === UP) pairs.push({ a: --i, b: null });
    else pairs.push({ a: null, b: --j });
  }
  return pairs.toReversed();
}
