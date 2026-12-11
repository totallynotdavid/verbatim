import { useState } from "react";
import type { ScoreView } from "@verbatim/contract";
import { errorMessage } from "../lib/api";
import { formatDuration } from "../lib/format";
import { scoreTone } from "../lib/labels";
import { MAX_TAKE_MS, useMicRecorder } from "../lib/useMicRecorder";
import { Badge, ErrorText } from "../ui";

/** A saved recording of the student: a retry of a note or a practice take on the agenda. */
export type SavedTake = {
  id: string;
  url: string;
  durationMs: number;
  recordedBy: string;
  score: ScoreView | null;
};

/** Record, listen back, then keep or discard. `save` uploads the take and reloads. */
export function TakeRecorder(props: {
  label: string;
  maxMs?: number;
  save: (blob: Blob, durationMs: number) => Promise<unknown>;
}) {
  const recorder = useMicRecorder(props.maxMs ?? MAX_TAKE_MS);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const take = recorder.take;

  const keep = async () => {
    if (!take) return;
    setSaving(true);
    setError(null);
    try {
      await props.save(take.blob, take.durationMs);
      recorder.discard();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setSaving(false);
  };

  return (
    <>
      {!recorder.supported ? (
        <p className="muted">This browser cannot record from the microphone.</p>
      ) : take ? (
        <div className="row wrap">
          <audio src={take.url} controls />
          <button type="button" className="button primary" disabled={saving} onClick={() => void keep()}>
            Keep take
          </button>
          <button type="button" className="button quiet" disabled={saving} onClick={recorder.discard}>
            Discard
          </button>
        </div>
      ) : (
        <div className="row">
          <button
            type="button"
            className="button"
            data-recording={recorder.recording || undefined}
            onClick={recorder.recording ? recorder.stop : recorder.start}
          >
            {recorder.recording ? `Stop · ${formatDuration(recorder.elapsedMs)}` : props.label}
          </button>
        </div>
      )}
      <ErrorText>{recorder.error ?? error}</ErrorText>
    </>
  );
}

/** A saved take with its score. `remove` deletes it and reloads. */
export function TakeRow(props: { take: SavedTake; canDelete: boolean; remove: () => Promise<unknown> }) {
  const { take } = props;
  const [error, setError] = useState<string | null>(null);
  const score = take.score;

  const remove = async () => {
    try {
      await props.remove();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  return (
    <li className="list-row align-start">
      <span className="list-main">
        <audio src={take.url} controls preload="none" />
        {score?.status === "scoring" && <span className="muted">Scoring the take…</span>}
        {score?.status === "failed" && <ErrorText>{score.error ?? "Scoring failed."}</ErrorText>}
        {score?.status === "complete" && score.transcript && (
          <span className="muted">Heard: {score.transcript}</span>
        )}
        {score?.status === "complete" && score.words.length > 0 && (
          <span className="misses">
            {score.words.map((word, index) => (
              <span key={index} className="miss">
                {word.expected} → {word.heard || "nothing"}
              </span>
            ))}
          </span>
        )}
        <ErrorText>{error}</ErrorText>
      </span>
      <span className="row">
        {score?.status === "complete" && score.score !== null && (
          <Badge tone={scoreTone(score.score)}>{Math.round(score.score)}</Badge>
        )}
        <span className="muted">{formatDuration(take.durationMs)}</span>
        {props.canDelete && (
          <button type="button" className="button quiet danger" onClick={() => void remove()}>
            Delete
          </button>
        )}
      </span>
    </li>
  );
}

/** True while any take waits on the scorer, so the page polls. */
export const isScoring = (takes: SavedTake[]) => takes.some((take) => take.score?.status === "scoring");
