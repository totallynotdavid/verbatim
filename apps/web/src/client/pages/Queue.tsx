import { useState } from "react";
import { takesRetry, type DueCard, type Me } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { formatDate, formatDueIn } from "../lib/format";
import { GRADES, NOTE_TYPES } from "../lib/labels";
import { useClipPlayer } from "../lib/useClipPlayer";
import { useKeys } from "../lib/useKeys";
import { usePoll, useResource } from "../lib/useResource";
import { isScoring, TakeRecorder, TakeRow } from "../review/Takes";
import { Badge, Empty, ErrorText, Link, MarkedLine, PageHeader, Pending } from "../ui";

const SCORING_POLL_MS = 4000;

/** One due card at a time. A graded card leaves the server's due list, so the next is always the first. */
export function QueuePage({ me }: { me: Me }) {
  const queue = useResource(api.queue);
  const [done, setDone] = useState(0);
  const card = queue.data?.due[0] ?? null;
  const scoring = card ? isScoring(card.retries) : false;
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
  return (
    <section className="stack-sm takes">
      <h2>Say it again</h2>
      {canRecord && (
        <TakeRecorder
          label="Record a take"
          save={async (blob, durationMs) => {
            await api.saveRetry(card.id, blob, durationMs);
            await reload();
          }}
        />
      )}
      {card.retries.length > 0 && (
        <ul className="list">
          {card.retries.map((retry) => (
            <TakeRow
              key={retry.id}
              take={retry}
              canDelete={retry.recordedBy === me.id}
              remove={async () => {
                await api.removeRetry(retry.id);
                await reload();
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
