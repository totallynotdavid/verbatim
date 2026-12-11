import { describe, expect, it } from "vitest";
import { align, words, type Pair } from "../src/client/lib/align";
import { wordDiff } from "../src/client/lib/wordDiff";

const keys = (text: string) => words(text).map((word) => word.key);

/** The words of `b` each word of `a` landed on, or null where `a` has a gap. */
const landing = (pairs: Pair[], a: string, b: string) => {
  const to = keys(b);
  return keys(a).map((_, index) => {
    const pair = pairs.find((item) => item.a === index);
    return pair?.b == null ? null : to[pair.b];
  });
};

describe("align", () => {
  it.each([
    {
      name: "fit finds the passage inside speech around it",
      a: "Peru borders Brazil",
      b: "uh so Peru borders Brazil and that's it",
      landed: ["peru", "borders", "brazil"],
    },
    {
      name: "fit pairs a misheard word with what the captions heard",
      a: "Peru borders Brazil",
      b: "okay Peru orders Brazil",
      landed: ["peru", "orders", "brazil"],
    },
    {
      name: "fit leaves a skipped word without a partner",
      a: "Chile is long and narrow",
      b: "Chile is long narrow right",
      landed: ["chile", "is", "long", null, "narrow"],
    },
  ])("$name", ({ a, b, landed }) => {
    expect(landing(align(keys(a), keys(b), "fit"), a, b)).toEqual(landed);
  });

  it("puts every word of both sides in exactly one pair, in order", () => {
    const a = keys("the hardest part was the latency of the response");
    const b = keys("well the hardest was choosing the latency of response today");
    for (const mode of ["global", "fit"] as const) {
      const pairs = align(a, b, mode);
      expect(
        pairs.flatMap((pair) => (pair.a === null ? [] : [pair.a])),
        mode,
      ).toEqual(a.map((_, i) => i));
      expect(
        pairs.flatMap((pair) => (pair.b === null ? [] : [pair.b])),
        mode,
      ).toEqual(b.map((_, i) => i));
    }
  });

  it("handles an empty side", () => {
    expect(align([], ["a", "b"], "fit")).toEqual([
      { a: null, b: 0 },
      { a: null, b: 1 },
    ]);
    expect(align(["a"], [], "global")).toEqual([{ a: 0, b: null }]);
  });
});

describe("words", () => {
  it("keeps contractions whole and ignores case, punctuation and apostrophe style", () => {
    expect(keys("That’s it, Peru's coast!")).toEqual(["that's", "it", "peru's", "coast"]);
  });
});

describe("wordDiff", () => {
  it.each([
    {
      name: "a replaced word",
      from: "We was processing",
      to: "We were processing",
      pieces: [
        { kind: "same", text: "We " },
        { kind: "removed", text: "was" },
        { kind: "same", text: " " },
        { kind: "added", text: "were" },
        { kind: "same", text: " processing" },
      ],
    },
    {
      name: "a dropped word",
      from: "to retry the failed jobs.",
      to: "to retry failed jobs.",
      pieces: [
        { kind: "same", text: "to retry " },
        { kind: "removed", text: "the" },
        { kind: "same", text: " failed jobs." },
      ],
    },
    {
      name: "a dropped first word",
      from: "So, um, in my last job",
      to: "In my last job",
      pieces: [
        { kind: "removed", text: "So" },
        { kind: "same", text: " " },
        { kind: "removed", text: "um" },
        { kind: "same", text: " In my last job" },
      ],
    },
    {
      name: "an added word",
      from: "I went to Lima",
      to: "I went to Lima yesterday",
      pieces: [
        { kind: "same", text: "I went to Lima " },
        { kind: "added", text: "yesterday" },
      ],
    },
    {
      name: "case and punctuation only",
      from: "the response",
      to: "The response.",
      pieces: [{ kind: "same", text: "The response." }],
    },
  ])("$name", ({ from, to, pieces }) => {
    expect(wordDiff(from, to)).toEqual(pieces);
  });
});
