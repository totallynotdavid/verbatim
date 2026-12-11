import { MAX_CORRECTION_LENGTH, type AnnotationView, type LineView } from "@verbatim/contract";
import { wordDiff } from "../lib/wordDiff";

/** The words a note covers: its range, or the whole line. */
export const notedText = (line: LineView, range: { start: number; end: number } | null) =>
  range ? line.text.slice(range.start, range.end) : line.text;

export const noteRange = (note: AnnotationView) =>
  note.charStart !== null && note.charEnd !== null ? { start: note.charStart, end: note.charEnd } : null;

/** A correction only exists when the tutor changed the words; blank or unchanged proposes none. */
export function proposedWording(value: string, noted: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" || trimmed === noted.trim() ? null : trimmed;
}

/** The "Better wording" field, prefilled with the noted words, with a live diff once it changes. */
export function CorrectionField(props: { noted: string; value: string; onChange: (value: string) => void }) {
  const proposed = proposedWording(props.value, props.noted);
  return (
    <div className="stack-sm">
      <label className="field">
        <span>Better wording</span>
        <textarea
          className="input"
          rows={2}
          maxLength={MAX_CORRECTION_LENGTH}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
        />
      </label>
      {proposed ? (
        <WordDiff from={props.noted} to={proposed} />
      ) : (
        <span className="muted">
          Rewrite the words to propose a change. Left as is, the note proposes none.
        </span>
      )}
    </div>
  );
}

export function WordDiff(props: { from: string; to: string }) {
  return (
    <span className="word-diff">
      {wordDiff(props.from, props.to).map((piece, index) =>
        piece.kind === "added" ? (
          <ins key={index}>{piece.text}</ins>
        ) : piece.kind === "removed" ? (
          <del key={index}>{piece.text}</del>
        ) : (
          piece.text
        ),
      )}
    </span>
  );
}
