import { useState } from "react";
import { MAX_TITLE_LENGTH, type Review } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { formatDateTime, formatLength } from "../lib/format";
import { LESSON_STATUS, isRunActive } from "../lib/labels";
import { go } from "../lib/location";
import { RECORDING_KEY, useClipPlayer } from "../lib/useClipPlayer";
import { useKeys } from "../lib/useKeys";
import { usePoll, useResource } from "../lib/useResource";
import { Badge, ErrorText, PageHeader, Pending } from "../ui";
import { AgendaPanel } from "./AgendaPanel";
import { InterviewPanel, type Span } from "./InterviewPanel";
import { NotesPanel } from "./NotesPanel";
import { PlayerBar } from "./PlayerBar";
import { ReadingPanel } from "./ReadingPanel";
import { SuggestionsPanel } from "./SuggestionsPanel";
import { isScoring } from "./Takes";
import { Transcript, type Composer } from "./Transcript";

const POLL_MS = 4000;

export function ReviewPage({ lessonId }: { lessonId: string }) {
  const review = useResource(() => api.review(lessonId));
  const data = review.data;
  const run = data?.analysis?.run ?? null;
  const waiting =
    data !== null &&
    (data.lesson.status === "recording" ||
      data.lesson.status === "processing" ||
      (run !== null && isRunActive(run.status)) ||
      data.agenda.some((item) => isScoring(item.takes)));
  usePoll(review.reload, waiting ? POLL_MS : null);

  if (!data) {
    return (
      <>
        <PageHeader title="Lesson" />
        <Pending error={review.error} />
      </>
    );
  }
  if (data.lesson.status === "planned") return <PlannedLesson review={data} reload={review.reload} />;
  return <LessonReview review={data} reload={review.reload} />;
}

function titleOf(review: Review): string {
  const { lesson } = review;
  if (lesson.title) return lesson.title;
  const partner = lesson.viewerRole === "tutor" ? lesson.studentName : lesson.tutorName;
  if (lesson.status === "planned") return "Next lesson";
  return partner ? `Lesson with ${partner}` : "Lesson";
}

function PlannedLesson({ review, reload }: { review: Review; reload: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    if (!window.confirm("Delete this plan and everything on it?")) return;
    try {
      await api.removePlan(review.lesson.id);
      go("/");
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };
  return (
    <>
      <PageHeader title={titleOf(review)}>
        <Badge tone={LESSON_STATUS.planned.tone}>{LESSON_STATUS.planned.label}</Badge>
      </PageHeader>
      <TitleEditor review={review} reload={reload} />
      <p className="notice">
        Start the extension in your next Meet call and it records into this plan. Until then, both of you can
        add topics and readings, and record yourselves practising each one.
      </p>
      <AgendaPanel review={review} reload={reload} />
      <div className="row">
        <button type="button" className="button quiet danger" onClick={() => void remove()}>
          Delete plan
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

/** The lesson's name, editable by either side. */
function TitleEditor({ review, reload }: { review: Review; reload: () => Promise<void> }) {
  const saved = review.lesson.title ?? "";
  const [title, setTitle] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await api.renameLesson(review.lesson.id, title.trim() || null);
      await reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };
  return (
    <form className="row" onSubmit={(event) => void save(event)}>
      <input
        className="input grow"
        aria-label="Lesson title"
        placeholder="Name this lesson, such as “Countries”"
        maxLength={MAX_TITLE_LENGTH}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      {title.trim() !== saved && (
        <button type="submit" className="button small">
          Save title
        </button>
      )}
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

type Tab = "notes" | "plan" | "reading" | "interview" | "suggestions";

/** The line a search result links to with ?line=, or the first line. */
function initialLine(review: Review): number {
  const lineId = new URLSearchParams(location.search).get("line");
  return Math.max(
    0,
    review.lines.findIndex((line) => line.id === lineId),
  );
}

function LessonReview({ review, reload }: { review: Review; reload: () => Promise<void> }) {
  const { lesson, lines } = review;
  const editable = !lesson.readOnly;
  const isTutor = lesson.viewerRole === "tutor";
  const canTag = isTutor && editable;
  const player = useClipPlayer(review.audio);
  const [current, setCurrent] = useState(() => initialLine(review));
  const [composer, setComposer] = useState<Composer | null>(null);
  const [span, setSpan] = useState<Span | null>(null);
  const [tab, setTab] = useState<Tab>("notes");
  const [renaming, setRenaming] = useState(false);
  const [follow, setFollow] = useState(true);
  const status = LESSON_STATUS[lesson.status];
  const length = lesson.endedAt === null ? null : formatLength(lesson.endedAt - lesson.startedAt);

  const tabs: { id: Tab; label: string }[] = [
    { id: "notes", label: `Notes ${review.annotations.length}` },
    { id: "plan", label: `Plan ${review.agenda.length}` },
  ];
  const readings = review.agenda.filter((item) => item.kind === "reading").length;
  if (readings > 0) tabs.push({ id: "reading", label: `Reading ${readings}` });
  tabs.push({ id: "interview", label: `Interview ${review.segments.length}` });
  if (review.analysis && editable)
    tabs.push({ id: "suggestions", label: `Suggestions ${review.analysis.suggestions.length}` });

  const play = (index: number) => {
    const line = lines[index];
    if (!line) return;
    setCurrent(index);
    if (player.playing && player.activeKey === line.id) player.stop();
    else if (player.status === "ready" && player.available(line)) player.play(line.id, line);
  };

  const jump = (lineId: string) => {
    const index = lines.findIndex((line) => line.id === lineId);
    if (index >= 0) setCurrent(index);
  };

  const compose = (next: Composer) => {
    jump(next.lineId);
    if (editable) setComposer(next);
  };

  const tagSpan = (next: Span) => {
    setSpan(next);
    setTab("interview");
  };

  useKeys((key) => {
    if (key === "j" || key === "ArrowDown") {
      setCurrent((index) => Math.min(lines.length - 1, index + 1));
      return true;
    }
    if (key === "k" || key === "ArrowUp") {
      setCurrent((index) => Math.max(0, index - 1));
      return true;
    }
    if (key === " ") {
      play(current);
      return true;
    }
    if (key === "p" && player.status === "ready") {
      if (player.playing && player.activeKey === RECORDING_KEY) player.stop();
      else player.playFrom(player.position());
      return true;
    }
    const line = lines[current];
    if (key === "n" && line && editable) {
      setComposer({ lineId: line.id, range: null });
      return true;
    }
    return false;
  });

  return (
    <>
      <PageHeader title={titleOf(review)}>
        <span className="muted">
          {formatDateTime(lesson.startedAt)}
          {length && ` · ${length}`}
        </span>
        <Badge tone={status.tone}>{status.label}</Badge>
        {editable && (
          <button type="button" className="button quiet small" onClick={() => setRenaming((on) => !on)}>
            {renaming ? "Done" : "Rename"}
          </button>
        )}
      </PageHeader>
      {renaming && <TitleEditor review={review} reload={reload} />}
      {lesson.readOnly && (
        <p className="notice">
          This lesson is from a past partnership. You can read and replay it, and keep studying its cards, but
          nobody can change its notes or plan.
        </p>
      )}
      {lesson.status === "recording" && (
        <p className="notice">The lesson is still being captured. New lines appear as they arrive.</p>
      )}
      {lesson.status === "processing" && (
        <p className="notice">The recording is being processed. This page updates by itself.</p>
      )}
      <audio ref={player.audioRef} preload="auto" hidden />
      <div className="review">
        <section className="transcript-pane stack-sm" aria-label="Transcript">
          <p className="muted keys">
            <kbd>j</kbd> <kbd>k</kbd> move · <kbd>space</kbd> play the line · <kbd>p</kbd> play on
            {editable && (
              <>
                {" "}
                · <kbd>n</kbd> note the line · select words to note them
                {canTag && ", or select across lines to tag an answer"}
              </>
            )}
          </p>
          {review.audio === null && (
            <p className="muted">This lesson has no recording, so lines do not play.</p>
          )}
          <PlayerBar
            player={player}
            lines={lines}
            current={current}
            follow={follow}
            onFollow={setFollow}
            onLine={setCurrent}
          />
          <ErrorText>{player.error}</ErrorText>
          <Transcript
            review={review}
            player={player}
            current={current}
            isTutor={canTag}
            composer={composer}
            onPlay={play}
            onCompose={setComposer}
            onSpan={tagSpan}
            reload={reload}
          />
        </section>
        <aside className="side-pane stack">
          <div className="tabs" role="tablist">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                className="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {tab === "notes" && <NotesPanel review={review} onJump={jump} reload={reload} />}
          {tab === "plan" && <AgendaPanel review={review} reload={reload} />}
          {tab === "reading" && (
            <ReadingPanel review={review} player={player} onNote={compose} onJump={jump} />
          )}
          {tab === "interview" && (
            <InterviewPanel
              review={review}
              isTutor={canTag}
              span={span}
              onSpanDone={() => setSpan(null)}
              onJump={jump}
              reload={reload}
            />
          )}
          {tab === "suggestions" && review.analysis && (
            <SuggestionsPanel review={review} analysis={review.analysis} onJump={jump} reload={reload} />
          )}
        </aside>
      </div>
    </>
  );
}
