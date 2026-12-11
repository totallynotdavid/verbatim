import { describe, expect, it } from "vitest";
import { readPassage, type SpokenLine } from "../src/client/lib/reading";

const passage = "Peru borders Brazil and Chile. Its capital is Lima.";

const line = (id: string, text: string, startMs: number): SpokenLine => ({
  id,
  text,
  startMs,
  endMs: startMs + 4000,
});

/** Each passage word with its mark, or with what the captions heard instead. */
const marks = (text: string, lines: SpokenLine[]) =>
  readPassage(text, lines).sentences.map((sentence) =>
    sentence.words
      .map((word) => {
        const written = sentence.text.slice(word.start, word.end);
        if (word.mark === "heard") return written;
        return word.mark === "missed" ? `-${written}` : `${written}>${word.heard}`;
      })
      .join(" "),
  );

describe("readPassage", () => {
  it.each([
    {
      name: "read as written, with talk around it",
      lines: [
        line("l1", "Okay let me read it.", 0),
        line("l2", "Peru borders Brazil and Chile.", 5000),
        line("l3", "Its capital is Lima. Was that right?", 10000),
      ],
      want: ["Peru borders Brazil and Chile", "Its capital is Lima"],
    },
    {
      name: "a misheard word and a skipped word",
      lines: [line("l1", "Peru orders Brazil Chile. Its capital is Lima.", 0)],
      want: ["Peru borders>orders Brazil -and Chile", "Its capital is Lima"],
    },
  ])("$name", ({ lines, want }) => {
    expect(marks(passage, lines)).toEqual(want);
  });

  it("plays and anchors each sentence on the lines it was heard in", () => {
    const lines = [
      line("l1", "So. Peru borders Brazil", 0),
      line("l2", "and Chile. Its capital is Lima.", 5000),
    ];
    const [first, second] = readPassage(passage, lines).sentences;
    expect(first?.span).toEqual({ startMs: 0, endMs: 9000 });
    expect(first?.anchor).toEqual({ lineId: "l1", range: { start: 4, end: 23 } });
    expect(second?.span).toEqual({ startMs: 5000, endMs: 9000 });
    expect(second?.anchor).toEqual({ lineId: "l2", range: { start: 11, end: 30 } });
  });

  it("anchors to the whole line when the sentence fills it", () => {
    const [first] = readPassage(passage, [line("l1", "Peru borders Brazil and Chile.", 0)]).sentences;
    expect(first?.anchor).toEqual({ lineId: "l1", range: null });
  });

  it("reports a passage the captions do not hold as not found", () => {
    const reading = readPassage(passage, [line("l1", "We talked about my weekend instead.", 0)]);
    expect(reading.found).toBe(false);
    expect(readPassage(passage, []).found).toBe(false);
  });
});
