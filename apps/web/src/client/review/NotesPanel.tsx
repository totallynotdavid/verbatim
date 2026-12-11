import { useState } from "react";
import {
  ANNOTATION_TYPES,
  type AnnotationType,
  type AnnotationView,
  type LineView,
  type Review,
} from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { NOTE_TYPES } from "../lib/labels";
import { Badge, Empty, ErrorText, MarkedLine } from "../ui";
import { CorrectionField, noteRange, notedText, proposedWording, WordDiff } from "./Correction";
import { ModelPlayer, ModelTakeActions } from "./ModelTake";

export function NotesPanel(props: {
  review: Review;
  onJump: (lineId: string) => void;
  reload: () => Promise<void>;
}) {
  const lines = new Map(props.review.lines.map((line) => [line.id, line]));
  const notes = props.review.annotations.toSorted(
    (a, b) =>
      (lines.get(a.lineId)?.order ?? 0) - (lines.get(b.lineId)?.order ?? 0) ||
      (a.charStart ?? -1) - (b.charStart ?? -1),
  );

  if (notes.length === 0) {
    return (
      <Empty title="No notes yet">
        <p className="muted">
          Select words in the transcript, or press n on a line, to note what to practise.
        </p>
      </Empty>
    );
  }
  return (
    <ul className="list">
      {notes.map((note) => (
        <NoteRow
          key={note.id}
          note={note}
          line={lines.get(note.lineId)}
          onJump={props.onJump}
          reload={props.reload}
        />
      ))}
    </ul>
  );
}

function NoteRow(props: {
  note: AnnotationView;
  line: LineView | undefined;
  onJump: (lineId: string) => void;
  reload: () => Promise<void>;
}) {
  const { note, line } = props;
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState<AnnotationType>(note.type);
  const [text, setText] = useState(note.note);
  const noted = line ? notedText(line, noteRange(note)) : "";
  const [wording, setWording] = useState(note.correction ?? noted);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = NOTE_TYPES[note.type];

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await props.reload();
      setEditing(false);
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };

  return (
    <li className="note stack-sm">
      <div className="row wrap">
        <Badge tone={label.tone} title={label.hint}>
          {label.label}
        </Badge>
        <span className="muted">
          {note.source === "auto" ? "Confirmed suggestion" : (note.authorName ?? "")}
        </span>
      </div>
      {line && (
        <button type="button" className="quote" onClick={() => props.onJump(line.id)}>
          <MarkedLine text={line.text} start={note.charStart} end={note.charEnd} />
        </button>
      )}
      {editing ? (
        <div className="stack-sm">
          <select
            className="input"
            value={type}
            onChange={(event) => setType(event.target.value as AnnotationType)}
          >
            {ANNOTATION_TYPES.map((option) => (
              <option key={option} value={option}>
                {NOTE_TYPES[option].label}
              </option>
            ))}
          </select>
          <textarea
            className="input"
            rows={2}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {line && <CorrectionField noted={noted} value={wording} onChange={setWording} />}
          <div className="row">
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  api.editNote(note.id, {
                    type,
                    note: text.trim(),
                    ...(line ? { correction: proposedWording(wording, noted) } : {}),
                  }),
                )
              }
            >
              Save
            </button>
            <button type="button" className="button quiet" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {note.correction && (
            <p>
              <span className="muted">Better: </span>
              {line ? <WordDiff from={noted} to={note.correction} /> : note.correction}
            </p>
          )}
          {note.note && <p>{note.note}</p>}
          <ModelPlayer note={note} />
        </>
      )}
      {note.isOwn && !editing && (
        <ModelTakeActions
          note={note}
          reload={props.reload}
          edit={
            <button type="button" className="button quiet small" onClick={() => setEditing(true)}>
              Edit
            </button>
          }
          remove={
            <button
              type="button"
              className="button quiet small danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Delete this note? Its review card goes with it."))
                  void act(() => api.removeNote(note.id));
              }}
            >
              Delete
            </button>
          }
        />
      )}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}
