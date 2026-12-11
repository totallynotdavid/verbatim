import { useState } from "react";
import {
  RUBRIC_DIMENSIONS,
  RUBRIC_RATINGS,
  type Question,
  type Review,
  type RubricDimension,
  type RubricEntry,
  type SegmentView,
} from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { DIMENSION, RATING, TOPIC } from "../lib/labels";
import { useResource } from "../lib/useResource";
import { Badge, Empty, ErrorText, Link } from "../ui";

/** A stretch of lines the tutor selected, waiting for a question. */
export type Span = { startLineId: string; endLineId: string };

type Draft = Partial<Record<RubricDimension, RubricEntry>>;

export function InterviewPanel(props: {
  review: Review;
  isTutor: boolean;
  span: Span | null;
  onSpanDone: () => void;
  onJump: (lineId: string) => void;
  reload: () => Promise<void>;
}) {
  const { review, isTutor } = props;
  const questions = useResource<Question[]>(() => (isTutor ? api.questions() : Promise.resolve([])));
  const segments = review.segments.toSorted((a, b) => a.startOrder - b.startOrder);

  return (
    <div className="stack">
      {isTutor && props.span && (
        <TagSpan
          review={review}
          span={props.span}
          questions={questions.data ?? []}
          onDone={props.onSpanDone}
          reload={props.reload}
        />
      )}
      {segments.length === 0 && !props.span && (
        <Empty title="No answers tagged">
          <p className="muted">
            {isTutor
              ? "Select across two or more lines in the transcript to tag an answer with its interview question."
              : "Your tutor has not tagged any interview answers in this lesson."}
          </p>
        </Empty>
      )}
      {segments.map((segment) => (
        <SegmentCard
          key={segment.id}
          segment={segment}
          isTutor={isTutor}
          questions={questions.data ?? []}
          onJump={props.onJump}
          reload={props.reload}
        />
      ))}
    </div>
  );
}

function QuestionSelect(props: { questions: Question[]; value: string; onChange: (id: string) => void }) {
  return (
    <select className="input" value={props.value} onChange={(event) => props.onChange(event.target.value)}>
      <option value="" disabled>
        Pick a question
      </option>
      {props.questions.map((question) => (
        <option key={question.id} value={question.id}>
          {question.prompt}
        </option>
      ))}
    </select>
  );
}

function TagSpan(props: {
  review: Review;
  span: Span;
  questions: Question[];
  onDone: () => void;
  reload: () => Promise<void>;
}) {
  const [questionId, setQuestionId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const order = (id: string) => props.review.lines.find((line) => line.id === id)?.order ?? 0;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.addSegment(props.review.lesson.id, { questionId, ...props.span });
      await props.reload();
      props.onDone();
    } catch (cause) {
      setError(errorMessage(cause));
      setSaving(false);
    }
  };

  return (
    <div className="panel stack-sm">
      <p>
        Tag lines {order(props.span.startLineId) + 1} to {order(props.span.endLineId) + 1} as an answer
      </p>
      {props.questions.length === 0 ? (
        <p className="muted">
          No questions yet. <Link href="/questions">Add one</Link> first.
        </p>
      ) : (
        <QuestionSelect questions={props.questions} value={questionId} onChange={setQuestionId} />
      )}
      <ErrorText>{error}</ErrorText>
      <div className="row">
        <button
          type="button"
          className="button primary"
          disabled={!questionId || saving}
          onClick={() => void save()}
        >
          Tag answer
        </button>
        <button type="button" className="button quiet" onClick={props.onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function SegmentCard(props: {
  segment: SegmentView;
  isTutor: boolean;
  questions: Question[];
  onJump: (lineId: string) => void;
  reload: () => Promise<void>;
}) {
  const { segment, isTutor } = props;
  const [error, setError] = useState<string | null>(null);
  const question = segment.question;

  const act = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
      await props.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  return (
    <article className="panel stack-sm">
      <div className="row wrap">
        {question && <Badge tone={TOPIC[question.topic].tone}>{TOPIC[question.topic].label}</Badge>}
        <button
          type="button"
          className="button quiet small"
          onClick={() => props.onJump(segment.startLineId)}
        >
          Lines {segment.startOrder + 1}–{segment.endOrder + 1}
        </button>
      </div>
      {isTutor ? (
        <QuestionSelect
          questions={props.questions}
          value={segment.questionId}
          onChange={(questionId) => void act(() => api.editSegment(segment.id, { questionId }))}
        />
      ) : (
        <p className="segment-question">{question?.prompt ?? "A question that was since removed"}</p>
      )}
      {isTutor ? (
        <RubricEditor key={segment.rubric?.updatedAt ?? 0} segment={segment} act={act} />
      ) : (
        <RubricView segment={segment} />
      )}
      {isTutor && (
        <div className="row">
          <button
            type="button"
            className="button quiet small danger"
            onClick={() => {
              if (window.confirm("Remove this tagged answer and its rubric?"))
                void act(() => api.removeSegment(segment.id));
            }}
          >
            Remove answer
          </button>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </article>
  );
}

function RubricEditor(props: { segment: SegmentView; act: (action: () => Promise<void>) => Promise<void> }) {
  const { segment } = props;
  const [draft, setDraft] = useState<Draft>(() =>
    Object.fromEntries(RUBRIC_DIMENSIONS.map((dimension) => [dimension, { ...segment.rubric?.[dimension] }])),
  );
  const [saving, setSaving] = useState(false);

  const update = (dimension: RubricDimension, entry: RubricEntry) =>
    setDraft((previous) => ({ ...previous, [dimension]: { ...previous[dimension], ...entry } }));

  const save = async () => {
    setSaving(true);
    await props.act(() => api.saveRubric(segment.id, draft));
    setSaving(false);
  };

  return (
    <div className="stack-sm">
      {RUBRIC_DIMENSIONS.map((dimension) => {
        const entry = draft[dimension] ?? {};
        return (
          <fieldset key={dimension} className="rubric-row stack-sm">
            <legend title={DIMENSION[dimension].hint}>{DIMENSION[dimension].label}</legend>
            <div className="row wrap" role="radiogroup" aria-label={DIMENSION[dimension].label}>
              {RUBRIC_RATINGS.map((rating) => (
                <button
                  key={rating}
                  type="button"
                  role="radio"
                  className="chip"
                  data-tone={RATING[rating].tone}
                  aria-checked={entry.rating === rating}
                  onClick={() => update(dimension, { rating: entry.rating === rating ? undefined : rating })}
                >
                  {RATING[rating].label}
                </button>
              ))}
            </div>
            <input
              className="input"
              placeholder="Note (optional)"
              value={entry.note ?? ""}
              onChange={(event) => update(dimension, { note: event.target.value })}
            />
          </fieldset>
        );
      })}
      <div className="row">
        <button type="button" className="button primary" disabled={saving} onClick={() => void save()}>
          Save rubric
        </button>
        {segment.rubric && (
          <button
            type="button"
            className="button quiet"
            onClick={() => void props.act(() => api.removeRubric(segment.id))}
          >
            Clear rubric
          </button>
        )}
      </div>
    </div>
  );
}

function RubricView({ segment }: { segment: SegmentView }) {
  const rubric = segment.rubric;
  if (!rubric) return <p className="muted">Not scored yet.</p>;
  return (
    <dl className="rubric">
      {RUBRIC_DIMENSIONS.map((dimension) => {
        const entry = rubric[dimension];
        if (!entry?.rating && !entry?.note) return null;
        return (
          <div key={dimension} className="stack-sm">
            <dt title={DIMENSION[dimension].hint}>
              {DIMENSION[dimension].label}{" "}
              {entry.rating && <Badge tone={RATING[entry.rating].tone}>{RATING[entry.rating].label}</Badge>}
            </dt>
            {entry.note && <dd>{entry.note}</dd>}
          </div>
        );
      })}
    </dl>
  );
}
