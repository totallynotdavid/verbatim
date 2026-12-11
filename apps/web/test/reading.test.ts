import { describe, expect, it } from "vitest";
import type { HeardWord } from "@verbatim/contract";
import { type Reading, readPassage, readPassageFromAudio, type SpokenLine } from "../src/client/lib/reading";

const passage = "Peru borders Brazil and Chile. Its capital is Lima.";

const line = (id: string, text: string, startMs: number): SpokenLine => ({
  id,
  text,
  startMs,
  endMs: startMs + 4000,
});

/** Each passage word with its mark: -missed, ~unclear, or written>heard. */
const marksOf = (reading: Reading) =>
  reading.sentences.map((sentence) =>
    sentence.words
      .map((word) => {
        const written = sentence.text.slice(word.start, word.end);
        if (word.mark === "heard") return written;
        if (word.mark === "unclear") return `~${written}`;
        return word.mark === "missed" ? `-${written}` : `${written}>${word.heard}`;
      })
      .join(" "),
  );

const marks = (text: string, lines: SpokenLine[]) => marksOf(readPassage(text, lines));

/** One heard word per space-separated token, 300 ms apart from startMs, all clear unless scored. */
const heardFrom = (text: string, startMs: number, scores: Record<string, number> = {}): HeardWord[] =>
  text.split(" ").map((word, i) => ({
    word,
    startMs: startMs + i * 300,
    endMs: startMs + i * 300 + 250,
    score: scores[word] ?? 0.9,
  }));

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

describe("readPassageFromAudio", () => {
  const student = [
    line("l1", "Peru borders Brazil and Chile.", 5000),
    line("l2", "Its capital is Lima.", 10000),
  ];

  it("marks a word said as written but scored low as unclear, and a different word as misheard", () => {
    const heard = [
      ...heardFrom("Peru borders Brazil and Chile.", 5000, { Brazil: 0.2 }),
      ...heardFrom("Its capitol is Lima.", 10000),
    ];
    const reading = readPassageFromAudio(passage, heard, student);
    expect(marksOf(reading)).toEqual(["Peru borders ~Brazil and Chile", "Its capital>capitol is Lima"]);
    expect(reading.heard).toBe(8);
  });

  it("ignores words heard away from the student's lines", () => {
    // The tutor reads the second sentence at 30 s, far from any student line.
    const heard = [
      ...heardFrom("Peru borders Brazil and Chile.", 5000),
      ...heardFrom("Its capital is Lima.", 30000),
    ];
    expect(marksOf(readPassageFromAudio(passage, heard, student))).toEqual([
      "Peru borders Brazil and Chile",
      "-Its -capital -is -Lima",
    ]);
  });

  it("plays each sentence from its word times and keeps the caption anchor", () => {
    const heard = [
      ...heardFrom("Peru borders Brazil and Chile.", 5200),
      ...heardFrom("Its capital is Lima.", 10100),
    ];
    const [first, second] = readPassageFromAudio(passage, heard, student).sentences;
    expect(first?.span).toEqual({ startMs: 5200, endMs: 6650 });
    expect(first?.anchor).toEqual({ lineId: "l1", range: null });
    expect(second?.span).toEqual({ startMs: 10100, endMs: 11250 });
  });

  it("anchors to the nearest line when the captions missed the sentence", () => {
    const lines = [line("l1", "Um, sorry, the connection dropped.", 5000)];
    const [first] = readPassageFromAudio(
      passage,
      heardFrom("Peru borders Brazil and Chile.", 5500),
      lines,
    ).sentences;
    expect(first?.anchor).toEqual({ lineId: "l1", range: null });
  });

  it("reports a passage the recording does not hold as not found", () => {
    const heard = heardFrom("We talked about my weekend instead.", 5000);
    expect(readPassageFromAudio(passage, heard, student).found).toBe(false);
  });
});
