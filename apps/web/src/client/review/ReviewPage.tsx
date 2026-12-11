import { useState } from "react";
import type { Review } from "@verbatim/contract";
import { api } from "../lib/api";
import { formatDateTime, formatLength } from "../lib/format";
import { LESSON_STATUS, isRunActive } from "../lib/labels";
import { useClipPlayer } from "../lib/useClipPlayer";
import { useKeys } from "../lib/useKeys";
import { usePoll, useResource } from "../lib/useResource";
import { Badge, ErrorText, PageHeader, Pending } from "../ui";
import { InterviewPanel, type Span } from "./InterviewPanel";
import { NotesPanel } from "./NotesPanel";
import { SuggestionsPanel } from "./SuggestionsPanel";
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
      (run !== null && isRunActive(run.status)));
  usePoll(review.reload, waiting ? POLL_MS : null);

  if (!data) {
    return (
      <>
        <PageHeader title="Lesson" />
        <Pending error={review.error} />
      </>
    );
  }
  return <LessonReview review={data} reload={review.reload} />;
}

type Tab = "notes" | "interview" | "suggestions";

function LessonReview({ review, reload }: { review: Review; reload: () => Promise<void> }) {
  const { lesson, lines } = review;
  const isTutor = lesson.viewerRole === "tutor";
  const partner = isTutor ? lesson.studentName : lesson.tutorName;
  const player = useClipPlayer(review.audio);
  const [current, setCurrent] = useState(0);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [span, setSpan] = useState<Span | null>(null);
  const [tab, setTab] = useState<Tab>("notes");
  const status = LESSON_STATUS[lesson.status];
  const length = lesson.endedAt === null ? null : formatLength(lesson.endedAt - lesson.startedAt);

  const tabs: { id: Tab; label: string }[] = [
    { id: "notes", label: `Notes ${review.annotations.length}` },
    { id: "interview", label: `Interview ${review.segments.length}` },
  ];
  if (review.analysis)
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
    const line = lines[current];
    if (key === "n" && line) {
      setComposer({ lineId: line.id, range: null });
      return true;
    }
    return false;
  });

  return (
    <>
      <PageHeader title={partner ? `Lesson with ${partner}` : "Lesson"}>
        <span className="muted">
          {formatDateTime(lesson.startedAt)}
          {length && ` · ${length}`}
        </span>
        <Badge tone={status.tone}>{status.label}</Badge>
      </PageHeader>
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
            <kbd>j</kbd> <kbd>k</kbd> move · <kbd>space</kbd> play · <kbd>n</kbd> note the line · select words
            to note them
            {isTutor && ", or select across lines to tag an answer"}
          </p>
          {review.audio === null && (
            <p className="muted">This lesson has no recording, so lines do not play.</p>
          )}
          <ErrorText>{player.error}</ErrorText>
          <Transcript
            review={review}
            player={player}
            current={current}
            isTutor={isTutor}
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
          {tab === "interview" && (
            <InterviewPanel
              review={review}
              isTutor={isTutor}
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
