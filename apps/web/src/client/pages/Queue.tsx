import { useState } from "react";
import { takesRetry, type DueCard, type Me, type RetryView } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { formatDate, formatDueIn, formatDuration } from "../lib/format";
import { GRADES, NOTE_TYPES, scoreTone } from "../lib/labels";
import { useClipPlayer } from "../lib/useClipPlayer";
import { useKeys } from "../lib/useKeys";
import { useMicRecorder } from "../lib/useMicRecorder";
import { usePoll, useResource } from "../lib/useResource";
import { Badge, Empty, ErrorText, Link, MarkedLine, PageHeader, Pending } from "../ui";

const SCORING_POLL_MS = 4000;

/** One due card at a time. A graded card leaves the server's due list, so the next is always the first. */
export function QueuePage({ me }: { me: Me }) {
  const queue = useResource(api.queue);
  const [done, setDone] = useState(0);
  const card = queue.data?.due[0] ?? null;
  const scoring = card?.retries.some((retry) => retry.score?.status === "scoring") ?? false;
  usePoll(queue.reload, scoring ? SCORING_POLL_MS : null);

  if (!queue.data) {
    return (
      <>
        <PageHeader title="Review" />
        <Pending error={queue.error} />
      </>
    );
  }
  const total = done + queue.data.due.length;
  const { upcoming } = queue.data;

  return (
    <>
      <PageHeader title="Review">
        {total > 0 && (
          <span className="muted">
            {done} of {total} done today
          </span>
        )}
      </PageHeader>
      {card ? (
        <CardView
          key={card.id}
          card={card}
          me={me}
          reload={queue.reload}
          onGraded={async () => {
            await queue.reload();
            setDone((count) => count + 1);
          }}
        />
      ) : (
        <Empty title={done > 0 ? "All done for today" : "Nothing to review"}>
          <p className="muted">
            {upcoming.nextDueAt === null ? (
              "Cards come from the notes on your lessons."
            ) : (
              <NextDue at={upcoming.nextDueAt} withinWeek={upcoming.withinWeek} />
            )}
          </p>
        </Empty>
      )}
    </>
  );
}

function NextDue({ at, withinWeek }: { at: number; withinWeek: number }) {
  const [now] = useState(() => Date.now());
  return (
    <>
      The next card is due {formatDueIn(at, now)}. {withinWeek} come due this week.
    </>
  );
}

function CardView(props: {
  card: DueCard;
  me: Me;
  reload: () => Promise<void>;
  onGraded: () => Promise<void>;
}) {
  const { card } = props;
  const player = useClipPlayer(card.lesson.audio);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const type = NOTE_TYPES[card.annotation.type];
  const canPlay = player.status === "ready" && player.available(card.line);
  const canRetry = takesRetry(card.annotation);

  const playOriginal = () => {
    if (player.playing) player.stop();
    else player.play(card.id, card.line);
  };

  const grade = async (value: number) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.grade(card.id, value);
      await props.onGraded();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  useKeys((key) => {
    if (key === " " && canPlay) {
      playOriginal();
      return true;
    }
    const match = GRADES.find((option) => option.key === key);
    if (match) {
      void grade(match.grade);
      return true;
    }
    return false;
  });

  return (
    <article className="panel stack card">
      <audio ref={player.audioRef} preload="auto" hidden />
      <header className="row wrap">
        <Badge tone={type.tone} title={type.hint}>
          {type.label}
        </Badge>
        <span className="muted">
          From <Link href={`/lessons/${card.lesson.id}`}>{formatDate(card.lesson.startedAt)}</Link>
          {card.annotation.authorName && `, noted by ${card.annotation.authorName}`}
        </span>
      </header>
      <blockquote className="card-line">
        <MarkedLine text={card.line.text} start={card.annotation.charStart} end={card.annotation.charEnd} />
      </blockquote>
      {card.annotation.note && <p className="card-note">{card.annotation.note}</p>}
      {card.annotation.correction && <p className="card-note">Say: “{card.annotation.correction}”</p>}
      <div className="row wrap">
        <button type="button" className="button" disabled={!canPlay} onClick={playOriginal}>
          {player.playing ? "Stop" : "Play original"} <kbd>space</kbd>
        </button>
        {player.status === "loading" && <span className="muted">Loading the recording…</span>}
        {player.status === "absent" && <span className="muted">This lesson has no recording.</span>}
        {player.status === "ready" && !player.available(card.line) && (
          <span className="muted">This line falls outside the recording.</span>
        )}
        <ErrorText>{player.error}</ErrorText>
      </div>
      {card.annotation.model && (
        <div className="row wrap model-take">
          <span className="muted">Hear it said by {card.annotation.authorName ?? "your partner"}:</span>
          <audio src={card.annotation.model.url} controls preload="none" />
        </div>
      )}
      {(canRetry || card.retries.length > 0) && (
        <Retries card={card} me={props.me} canRecord={canRetry} reload={props.reload} />
      )}
      <div className="stack-sm">
        <p className="muted">How well can you say it now?</p>
        <div className="grade-grid">
          {GRADES.map((option) => (
            <button
              key={option.grade}
              type="button"
              className="button grade"
              disabled={busy}
              title={option.hint}
              onClick={() => void grade(option.grade)}
            >
              {option.label} <kbd>{option.key}</kbd>
            </button>
          ))}
        </div>
        <ErrorText>{error}</ErrorText>
      </div>
    </article>
  );
}

function Retries({
  card,
  me,
  canRecord,
  reload,
}: {
  card: DueCard;
  me: Me;
  canRecord: boolean;
  reload: () => Promise<void>;
}) {
  const recorder = useMicRecorder();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const take = recorder.take;

  const keep = async () => {
    if (!take) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveRetry(card.id, take.blob, take.durationMs);
      recorder.discard();
      await reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setSaving(false);
  };

  return (
    <section className="stack-sm retries">
      <h2>Say it again</h2>
      {!canRecord ? null : !recorder.supported ? (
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
            {recorder.recording ? `Stop · ${formatDuration(recorder.elapsedMs)}` : "Record a take"}
          </button>
        </div>
      )}
      <ErrorText>{recorder.error ?? error}</ErrorText>
      {card.retries.length > 0 && (
        <ul className="list">
          {card.retries.map((retry) => (
            <RetryRow key={retry.id} retry={retry} canDelete={retry.recordedBy === me.id} reload={reload} />
          ))}
        </ul>
      )}
    </section>
  );
}

function RetryRow({
  retry,
  canDelete,
  reload,
}: {
  retry: RetryView;
  canDelete: boolean;
  reload: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const score = retry.score;

  const remove = async () => {
    try {
      await api.removeRetry(retry.id);
      await reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  return (
    <li className="list-row align-start">
      <span className="list-main">
        <audio src={retry.url} controls preload="none" />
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
        <span className="muted">{formatDuration(retry.durationMs)}</span>
        {canDelete && (
          <button type="button" className="button quiet danger" onClick={() => void remove()}>
            Delete
          </button>
        )}
      </span>
    </li>
  );
}
