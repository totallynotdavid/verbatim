import type { Me } from "@verbatim/contract";
import { api } from "../lib/api";
import { count, formatDate, formatLength, formatTime } from "../lib/format";
import { LESSON_STATUS } from "../lib/labels";
import { usePoll, useResource } from "../lib/useResource";
import { Badge, Empty, Link, PageHeader, Pending } from "../ui";

const PROCESSING_POLL_MS = 10_000;

export function LessonsPage({ me }: { me: Me }) {
  const lessons = useResource(api.lessons);
  const waiting = lessons.data?.some(
    (lesson) => lesson.status === "processing" || lesson.status === "recording",
  );
  usePoll(lessons.reload, waiting ? PROCESSING_POLL_MS : null);

  return (
    <>
      <PageHeader title="Lessons" />
      {!me.standingConsent && (
        <p className="notice">
          Recording is off until you agree to it. <Link href="/settings">Turn it on in settings</Link>.
        </p>
      )}
      {!lessons.data ? (
        <Pending error={lessons.error} />
      ) : lessons.data.length === 0 ? (
        <Empty title="No lessons yet">
          <p className="muted">
            Lessons appear here after the extension records a Meet call with your {me.partner?.name}.{" "}
            <Link href="/connect">Connect the extension</Link>.
          </p>
        </Empty>
      ) : (
        <ul className="list">
          {lessons.data.map((lesson) => {
            const status = LESSON_STATUS[lesson.status];
            const length = formatLength(lesson.audioDurationMs);
            return (
              <li key={lesson.id}>
                <Link href={`/lessons/${lesson.id}`} className="list-row">
                  <span className="list-main">
                    <strong>{formatDate(lesson.startedAt)}</strong>
                    <span className="muted">
                      {formatTime(lesson.startedAt)}
                      {length && ` · ${length}`}
                      {!lesson.hasAudio && " · no audio"}
                    </span>
                  </span>
                  <span className="muted">{count(lesson.annotationCount, "note")}</span>
                  <Badge tone={status.tone}>{status.label}</Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
