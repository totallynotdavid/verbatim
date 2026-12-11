import { align, words, type Word } from "./align";

export type WordMark = "heard" | "misheard" | "missed";

/** A passage word, by its offsets in the sentence, and what the captions had in its place. */
export type ReadWord = { start: number; end: number; mark: WordMark; heard: string | null };

export type SpokenLine = { id: string; text: string; startMs: number; endMs: number };

export type ReadSentence = {
  text: string;
  words: ReadWord[];
  /** The lesson-clock span of the lines the sentence was heard in; null when none of it was. */
  span: { startMs: number; endMs: number } | null;
  /** The line holding most of the sentence, and the heard words' range in it (null for the whole line). */
  anchor: { lineId: string; range: { start: number; end: number } | null } | null;
};

export type Reading = { sentences: ReadSentence[]; heard: number; total: number; found: boolean };

const SENTENCE_BREAK = /(?<=[.!?])\s+/;

/** Below this share of words heard as written, the alignment is noise: the passage was not read. */
const FOUND_SHARE = 0.3;

type Spoken = Word & { line: number };

/**
 * Lines up a passage with the captions of the lines it was read in. The passage fits inside the
 * speech, so talk before and after the reading costs nothing.
 */
export function readPassage(passage: string, lines: readonly SpokenLine[]): Reading {
  const texts = passage
    .trim()
    .split(SENTENCE_BREAK)
    .filter((text) => text.trim() !== "");
  const written = texts.map((text) => words(text));
  const spoken: Spoken[] = lines.flatMap((line, index) =>
    words(line.text).map((word) => ({ ...word, line: index })),
  );
  const flat = written.flatMap((sentence, s) => sentence.map((word, w) => ({ ...word, s, w })));
  const pairs = align(
    flat.map((word) => word.key),
    spoken.map((word) => word.key),
    "fit",
  );

  const matched: (Spoken | null)[] = Array.from({ length: flat.length }, () => null);
  for (const pair of pairs) {
    if (pair.a !== null && pair.b !== null) matched[pair.a] = spoken[pair.b] ?? null;
  }

  let heard = 0;
  let offset = 0;
  const sentences = texts.map((text, s) => {
    const own = matched.slice(offset, offset + (written[s]?.length ?? 0));
    offset += own.length;
    const readWords = (written[s] ?? []).map((word, w): ReadWord => {
      const said = own[w] ?? null;
      const mark: WordMark = said === null ? "missed" : said.key === word.key ? "heard" : "misheard";
      if (mark === "heard") heard += 1;
      return { start: word.start, end: word.end, mark, heard: said?.key ?? null };
    });
    const said = own.filter((word): word is Spoken => word !== null);
    return { text, words: readWords, span: spanOf(said, lines), anchor: anchorOf(said, lines) };
  });

  const total = flat.length;
  return { sentences, heard, total, found: total > 0 && heard / total >= FOUND_SHARE };
}

function spanOf(said: readonly Spoken[], lines: readonly SpokenLine[]): ReadSentence["span"] {
  const touched = said.map((word) => lines[word.line]).filter((line) => line !== undefined);
  if (touched.length === 0) return null;
  return {
    startMs: Math.min(...touched.map((line) => line.startMs)),
    endMs: Math.max(...touched.map((line) => line.endMs)),
  };
}

function anchorOf(said: readonly Spoken[], lines: readonly SpokenLine[]): ReadSentence["anchor"] {
  const counts = new Map<number, number>();
  for (const word of said) counts.set(word.line, (counts.get(word.line) ?? 0) + 1);
  let best: number | null = null;
  for (const [line, count] of counts) {
    if (best === null || count > (counts.get(best) ?? 0)) best = line;
  }
  const line = best === null ? undefined : lines[best];
  if (!line) return null;
  const inLine = said.filter((word) => word.line === best);
  const start = Math.min(...inLine.map((word) => word.start));
  const end = Math.max(...inLine.map((word) => word.end));
  const all = words(line.text);
  const whole = start <= (all[0]?.start ?? 0) && end >= (all.at(-1)?.end ?? line.text.length);
  return { lineId: line.id, range: whole ? null : { start, end } };
}
