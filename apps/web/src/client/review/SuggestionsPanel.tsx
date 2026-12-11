import { useState } from "react";
import type { Review, SuggestionView } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { RUN_STATUS, isRunActive } from "../lib/labels";
import { Empty, ErrorText, MarkedLine } from "../ui";

type Analysis = NonNullable<Review["analysis"]>;

/** The tutor's view of WhisperX runs. The student never sees a suggestion until the tutor confirms it. */
export function SuggestionsPanel(props: {
  review: Review;
  analysis: Analysis;
  onJump: (lineId: string) => void;
  reload: () => Promise<void>;
}) {
  const { analysis, review } = props;
  const run = analysis.run;
  const active = run !== null && isRunActive(run.status);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lines = new Map(review.lines.map((line) => [line.id, line]));

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await props.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };

  return (
    <div className="stack">
      <div className="panel stack-sm">
        {run === null && (
          <p>WhisperX listens to the recording and flags words the student may have mispronounced.</p>
        )}
        {run !== null && (
          <p>
            {RUN_STATUS[run.status]}
            {run.status === "complete" &&
              ` Read ${run.wordsRead ?? 0} words and flagged ${run.suggestionsCreated ?? 0}.`}
          </p>
        )}
        {run?.status === "failed" && <ErrorText>{run.error}</ErrorText>}
        {(analysis.confirmedCount > 0 || analysis.dismissedCount > 0) && (
          <p className="muted">
            {analysis.confirmedCount} confirmed, {analysis.dismissedCount} dismissed.
          </p>
        )}
        <div className="row">
          {active ? (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void act(() => api.cancelRun(run.id))}
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              className="button primary"
              disabled={busy || review.audio === null}
              onClick={() => void act(() => api.startRun(review.lesson.id))}
            >
              {run === null ? "Find likely slips" : "Run again"}
            </button>
          )}
          {review.audio === null && <span className="muted">This lesson has no recording.</span>}
        </div>
        <ErrorText>{error}</ErrorText>
      </div>
      {analysis.suggestions.length === 0 && run?.status === "complete" && (
        <Empty title="Nothing left to review">
          <p className="muted">Every flagged word has been confirmed or dismissed.</p>
        </Empty>
      )}
      {analysis.suggestions.length > 0 && (
        <ul className="list">
          {analysis.suggestions.map((suggestion) => (
            <SuggestionRow
              key={suggestion.id}
              suggestion={suggestion}
              text={lines.get(suggestion.lineId)?.text ?? ""}
              onJump={props.onJump}
              reload={props.reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function SuggestionRow(props: {
  suggestion: SuggestionView;
  text: string;
  onJump: (lineId: string) => void;
  reload: () => Promise<void>;
}) {
  const { suggestion } = props;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await props.reload();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <li className="note stack-sm">
      <button type="button" className="quote" onClick={() => props.onJump(suggestion.lineId)}>
        <MarkedLine text={props.text} start={suggestion.charStart} end={suggestion.charEnd} />
      </button>
      <p>
        {suggestion.note}
        {suggestion.confidence !== null && (
          <span className="muted"> · heard with {Math.round(suggestion.confidence * 100)}% confidence</span>
        )}
      </p>
      <div className="row">
        <button
          type="button"
          className="button small"
          disabled={busy}
          onClick={() => void act(() => api.confirmSuggestion(suggestion.id, {}))}
        >
          Confirm
        </button>
        <button
          type="button"
          className="button quiet small"
          disabled={busy}
          onClick={() => void act(() => api.dismissSuggestion(suggestion.id))}
        >
          Dismiss
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </li>
  );
}
