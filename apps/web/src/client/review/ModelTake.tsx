import { useState, type ReactNode } from "react";
import { MAX_MODEL_TAKE_MS, type AnnotationView } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { formatDuration } from "../lib/format";
import { useMicRecorder } from "../lib/useMicRecorder";
import { ErrorText } from "../ui";

/** The saved recording of how the note's words should sound, for both people. */
export function ModelPlayer(props: { note: AnnotationView }) {
  const { model, authorName } = props.note;
  if (!model) return null;
  return (
    <div className="row wrap model-take">
      <span className="muted">Said by {authorName ?? "your partner"}:</span>
      <audio src={model.url} controls preload="none" />
    </div>
  );
}

/** The author's record, preview, keep and remove buttons, placed in the note's action row. */
export function ModelTakeActions(props: {
  note: AnnotationView;
  reload: () => Promise<void>;
  /** The note's own Edit and Delete buttons, which frame the recording buttons. */
  edit: ReactNode;
  remove: ReactNode;
}) {
  const { note } = props;
  const recorder = useMicRecorder(MAX_MODEL_TAKE_MS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const take = recorder.take;

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      recorder.discard();
      await props.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };

  return (
    <>
      {take ? (
        <div className="row wrap model-take">
          <audio src={take.url} controls />
          <button
            type="button"
            className="button primary small"
            disabled={busy}
            onClick={() => void act(() => api.saveModelTake(note.id, take.blob, take.durationMs))}
          >
            Keep recording
          </button>
          <button type="button" className="button quiet small" disabled={busy} onClick={recorder.discard}>
            Discard
          </button>
        </div>
      ) : (
        <div className="row wrap">
          {props.edit}
          {recorder.supported && (
            <button
              type="button"
              className="button quiet small"
              data-recording={recorder.recording || undefined}
              title={`Record the words as they should sound, up to ${MAX_MODEL_TAKE_MS / 1000} seconds`}
              onClick={recorder.recording ? recorder.stop : recorder.start}
            >
              {recorder.recording
                ? `Stop · ${formatDuration(recorder.elapsedMs)}`
                : note.model
                  ? "Record again"
                  : "Record how to say it"}
            </button>
          )}
          {note.model && !recorder.recording && (
            <button
              type="button"
              className="button quiet small danger"
              disabled={busy}
              onClick={() => void act(() => api.removeModelTake(note.id))}
            >
              Remove recording
            </button>
          )}
          {props.remove}
        </div>
      )}
      <ErrorText>{recorder.error ?? error}</ErrorText>
    </>
  );
}
