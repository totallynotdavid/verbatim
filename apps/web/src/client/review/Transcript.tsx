import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ANNOTATION_TYPES, type AnnotationType, type LineView, type Review } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { formatClock } from "../lib/format";
import { NOTE_TYPES, type Tone } from "../lib/labels";
import { selectedLineIds, selectionWithin, splitByRanges, trimRange, type TextRange } from "../lib/textRange";
import type { ClipPlayer } from "../lib/useClipPlayer";
import { Badge, ErrorText } from "../ui";
import { CorrectionField, notedText, proposedWording } from "./Correction";
import type { Span } from "./InterviewPanel";

/** The line a note is being written for, and the words it covers; null covers the whole line. */
export type Composer = {
  lineId: string;
  range: TextRange | null;
  /** Opens the composer with this type and wording proposed, as the reading tab does for a sentence. */
  type?: AnnotationType;
  correction?: string;
};

type Highlight = TextRange & { tone: Tone | "suggested" };

/** React attaches this ref when a line becomes current, so the keys keep it on screen. */
const scrollIntoView = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest" });

export function Transcript(props: {
  review: Review;
  player: ClipPlayer;
  current: number;
  isTutor: boolean;
  composer: Composer | null;
  onPlay: (index: number) => void;
  onCompose: (composer: Composer | null) => void;
  onSpan: (span: Span) => void;
  reload: () => Promise<void>;
}) {
  const { review, player, current } = props;
  const containerRef = useRef<HTMLDivElement>(null);

  if (review.lines.length === 0) {
    return <p className="muted">No lines yet.</p>;
  }

  const highlights = (line: LineView): Highlight[] => {
    const notes = review.annotations
      .filter((note) => note.lineId === line.id && note.charStart !== null && note.charEnd !== null)
      .map((note) => ({
        start: note.charStart ?? 0,
        end: note.charEnd ?? 0,
        tone: NOTE_TYPES[note.type].tone,
      }));
    const suggestions = (review.analysis?.suggestions ?? [])
      .filter((item) => item.lineId === line.id && item.charStart !== null && item.charEnd !== null)
      .map((item) => ({ start: item.charStart ?? 0, end: item.charEnd ?? 0, tone: "suggested" as const }));
    return [...notes, ...suggestions];
  };

  const select = () => {
    const container = containerRef.current;
    if (!container || review.lesson.readOnly) return;
    const ids = selectedLineIds(container);
    const first = ids[0];
    const last = ids.at(-1);
    if (ids.length === 1 && first) {
      const element = container.querySelector<HTMLElement>(`[data-line="${CSS.escape(first)}"]`);
      const line = review.lines.find((item) => item.id === first);
      const range = element ? selectionWithin(element) : null;
      if (!line || !range) return;
      props.onCompose({ lineId: first, range: trimRange(line.text, range) });
      window.getSelection()?.removeAllRanges();
    } else if (ids.length > 1 && first && last && props.isTutor) {
      props.onSpan({ startLineId: first, endLineId: last });
      window.getSelection()?.removeAllRanges();
    }
  };

  return (
    <div className="transcript" ref={containerRef} onMouseUp={select}>
      {review.lines.map((line, index) => {
        const previous = review.lines[index - 1];
        const speaker = line.speakerName ?? line.speakerLabel ?? "Speaker";
        const newSpeaker =
          !previous ||
          (previous.speakerName ?? previous.speakerLabel) !== (line.speakerName ?? line.speakerLabel);
        const lineNotes = review.annotations.filter(
          (note) => note.lineId === line.id && note.charStart === null,
        );
        const playable = player.status === "ready" && player.available(line);
        return (
          <div key={line.id}>
            {newSpeaker && <p className="speaker">{speaker}</p>}
            <div
              className="line"
              ref={index === current ? scrollIntoView : undefined}
              data-current={index === current || undefined}
              data-playing={(player.playing && player.activeKey === line.id) || undefined}
              data-answer={
                review.segments.some(
                  (segment) => segment.startOrder <= line.order && line.order <= segment.endOrder,
                ) || undefined
              }
            >
              <button
                type="button"
                className="line-time"
                disabled={!playable}
                title={playable ? "Play this line" : "No audio for this line"}
                onClick={() => props.onPlay(index)}
              >
                {formatClock(line.startMs)}
              </button>
              <p className="line-text" data-line={line.id}>
                {splitByRanges(line.text, highlights(line)).map((piece) => {
                  const top = piece.covering.find((item) => item.tone !== "suggested") ?? piece.covering[0];
                  if (!top) return piece.text;
                  return top.tone === "suggested" ? (
                    <mark key={piece.start} className="suggested">
                      {piece.text}
                    </mark>
                  ) : (
                    <mark key={piece.start} data-tone={top.tone}>
                      {piece.text}
                    </mark>
                  );
                })}
              </p>
              <span className="line-tools">
                {lineNotes.map((note) => (
                  <Badge key={note.id} tone={NOTE_TYPES[note.type].tone} title={note.note || undefined}>
                    {NOTE_TYPES[note.type].label}
                  </Badge>
                ))}
                {!review.lesson.readOnly && (
                  <button
                    type="button"
                    className="button quiet small"
                    onClick={() => props.onCompose({ lineId: line.id, range: null })}
                  >
                    Note
                  </button>
                )}
              </span>
            </div>
            {props.composer?.lineId === line.id && (
              <NoteComposer
                key={`${props.composer.range?.start}-${props.composer.range?.end}-${props.composer.correction}`}
                lessonId={review.lesson.id}
                line={line}
                composer={props.composer}
                onClose={() => props.onCompose(null)}
                reload={props.reload}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function NoteComposer(props: {
  lessonId: string;
  line: LineView;
  composer: Composer;
  onClose: () => void;
  reload: () => Promise<void>;
}) {
  const { line } = props;
  const { range } = props.composer;
  const noted = notedText(line, range);
  const [type, setType] = useState<AnnotationType>(props.composer.type ?? "pronunciation");
  const [note, setNote] = useState("");
  const [wording, setWording] = useState(props.composer.correction ?? noted);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.addNote(props.lessonId, {
        lineId: line.id,
        type,
        note: note.trim(),
        correction: proposedWording(wording, noted),
        ...(range ? { charStart: range.start, charEnd: range.end } : {}),
      });
      await props.reload();
      props.onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setSaving(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") props.onClose();
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
  };

  return (
    <form className="composer stack-sm" onSubmit={(event) => void save(event)}>
      <p className="muted">{range ? <>Noting “{noted}”</> : "Noting the whole line"}</p>
      <div className="row wrap" role="radiogroup" aria-label="Note type">
        {ANNOTATION_TYPES.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            className="chip"
            data-tone={NOTE_TYPES[option].tone}
            aria-checked={type === option}
            title={NOTE_TYPES[option].hint}
            onClick={() => setType(option)}
          >
            {NOTE_TYPES[option].label}
          </button>
        ))}
      </div>
      <textarea
        className="input"
        rows={2}
        autoFocus
        placeholder="What to work on (optional)"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <CorrectionField noted={noted} value={wording} onChange={setWording} />
      <ErrorText>{error}</ErrorText>
      <div className="row">
        <button type="submit" className="button primary" disabled={saving}>
          Save note
        </button>
        <button type="button" className="button quiet" onClick={props.onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
