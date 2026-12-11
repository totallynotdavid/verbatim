import { UNCLEAR_WORD_SCORE, type HeardWord } from "@verbatim/contract";
import { align, words, type Word } from "./align";

export type WordMark = "heard" | "unclear" | "misheard" | "missed";

/**
 * A passage word, by its offsets in the sentence, and what was heard in its place. The score is
 * WhisperX's for that word; null when the marks come from captions.
 */
export type ReadWord = {
  start: number;
  end: number;
  mark: WordMark;
  heard: string | null;
  score: number | null;
};

export type SpokenLine = { id: string; text: string; startMs: number; endMs: number };

export type ReadSentence = {
  text: string;
  words: ReadWord[];
  /** The lesson-clock span the sentence was heard in; null when none of it was. */
  span: { startMs: number; endMs: number } | null;
  /** The line holding most of the sentence, and the heard words' range in it (null for the whole line). */
  anchor: { lineId: string; range: { start: number; end: number } | null } | null;
};

export type Reading = { sentences: ReadSentence[]; heard: number; total: number; found: boolean };

const SENTENCE_BREAK = /(?<=[.!?])\s+/;

/** Below this share of words heard as written, the alignment is noise: the passage was not read. */
const FOUND_SHARE = 0.3;

/** How far a heard word may fall outside the reader's caption lines and still be theirs. */
const LINE_TOLERANCE_MS = 1_500;

/** Short words align too noisily to call unclear. */
const MIN_UNCLEAR_LENGTH = 2;

type Matched<T> = { text: string; written: Word[]; said: (T | null)[] };

/**
 * Lines up a passage, sentence by sentence, with a stream of spoken words. The passage fits
 * inside the speech, so talk before and after the reading costs nothing.
 */
function matchPassage<T extends { key: string }>(passage: string, spoken: readonly T[]): Matched<T>[] {
  const texts = passage
    .trim()
    .split(SENTENCE_BREAK)
    .filter((text) => text.trim() !== "");
  const written = texts.map((text) => words(text));
  const flat = written.flat();
  const pairs = align(
    flat.map((word) => word.key),
    spoken.map((word) => word.key),
    "fit",
  );
  const matched: (T | null)[] = Array.from({ length: flat.length }, () => null);
  for (const pair of pairs) {
    if (pair.a !== null && pair.b !== null) matched[pair.a] = spoken[pair.b] ?? null;
  }
  let offset = 0;
  return texts.map((text, s) => {
    const own = written[s] ?? [];
    const said = matched.slice(offset, offset + own.length);
    offset += own.length;
    return { text, written: own, said };
  });
}

/**
 * The spoken words that place a sentence. Substitutions alone do not: the fit pairs leftover
 * passage words with whatever talk is nearby, which would anchor a note on unrelated speech.
 */
function placing<T extends { key: string }>(written: Word[], said: (T | null)[]): T[] {
  if (!written.some((word, w) => said[w]?.key === word.key)) return [];
  return said.filter((word): word is T => word !== null);
}

function markOf(written: Word, said: { key: string } | null, score: number | null): WordMark {
  if (said === null) return "missed";
  if (said.key !== written.key) return "misheard";
  const unclear = score !== null && score < UNCLEAR_WORD_SCORE && written.key.length >= MIN_UNCLEAR_LENGTH;
  return unclear ? "unclear" : "heard";
}

function tally(sentences: ReadSentence[]): Reading {
  const all = sentences.flatMap((sentence) => sentence.words);
  const heard = all.filter((word) => word.mark === "heard" || word.mark === "unclear").length;
  const total = all.length;
  return { sentences, heard, total, found: total > 0 && heard / total >= FOUND_SHARE };
}

type Spoken = Word & { line: number };

/** Marks a passage against the captions of the lines it was read in. */
export function readPassage(passage: string, lines: readonly SpokenLine[]): Reading {
  const spoken: Spoken[] = lines.flatMap((line, index) =>
    words(line.text).map((word) => ({ ...word, line: index })),
  );
  const sentences = matchPassage(passage, spoken).map(({ text, written, said }): ReadSentence => {
    const readWords = written.map((word, w): ReadWord => {
      const match = said[w] ?? null;
      return {
        start: word.start,
        end: word.end,
        mark: markOf(word, match, null),
        heard: match?.key ?? null,
        score: null,
      };
    });
    const found = placing(written, said);
    return { text, words: readWords, span: spanOf(found, lines), anchor: anchorOf(found, lines) };
  });
  return tally(sentences);
}

type HeardKey = { key: string; word: HeardWord };

/**
 * Marks a passage against the words WhisperX heard in the recording, kept to the reader's
 * caption lines (all words when there are none). A note anchors where the captions place the
 * sentence, or else on the line spoken at that time.
 */
export function readPassageFromAudio(
  passage: string,
  heard: readonly HeardWord[],
  lines: readonly SpokenLine[],
): Reading {
  const theirs = lines.length === 0 ? heard : heard.filter((word) => nearLine(word, lines));
  const spoken: HeardKey[] = theirs.flatMap((word) => words(word.word).map(({ key }) => ({ key, word })));
  const captioned = readPassage(passage, lines).sentences;
  const sentences = matchPassage(passage, spoken).map(({ text, written, said }, s): ReadSentence => {
    const readWords = written.map((word, w): ReadWord => {
      const match = said[w] ?? null;
      const score = match?.word.score ?? null;
      return {
        start: word.start,
        end: word.end,
        mark: markOf(word, match, score),
        heard: match?.key ?? null,
        score,
      };
    });
    const found = placing(written, said).map((match) => match.word);
    const span =
      found.length === 0
        ? null
        : {
            startMs: Math.min(...found.map((word) => word.startMs)),
            endMs: Math.max(...found.map((word) => word.endMs)),
          };
    const anchor = captioned[s]?.anchor ?? (span === null ? null : lineAnchorAt(span, lines));
    return { text, words: readWords, span, anchor };
  });
  return tally(sentences);
}

/** Lesson-clock distance from a time to a line; zero inside it. */
const distanceTo = (line: SpokenLine, ms: number) =>
  ms < line.startMs ? line.startMs - ms : ms > line.endMs ? ms - line.endMs : 0;

function nearLine(word: HeardWord, lines: readonly SpokenLine[]): boolean {
  const middle = (word.startMs + word.endMs) / 2;
  return lines.some((line) => distanceTo(line, middle) <= LINE_TOLERANCE_MS);
}

function lineAnchorAt(
  span: { startMs: number; endMs: number },
  lines: readonly SpokenLine[],
): ReadSentence["anchor"] {
  const middle = (span.startMs + span.endMs) / 2;
  let best: SpokenLine | null = null;
  for (const line of lines) {
    if (best === null || distanceTo(line, middle) < distanceTo(best, middle)) best = line;
  }
  return best === null || distanceTo(best, middle) > LINE_TOLERANCE_MS
    ? null
    : { lineId: best.id, range: null };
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
