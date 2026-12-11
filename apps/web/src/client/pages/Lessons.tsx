import { useEffect, useState } from "react";
import type { LessonSummary, Me, SearchHit } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { count, formatDate, formatLength, formatTime } from "../lib/format";
import { LESSON_STATUS, SEARCH_KIND } from "../lib/labels";
import { go } from "../lib/location";
import { usePoll, useResource } from "../lib/useResource";
import { Badge, Empty, ErrorText, Link, PageHeader, Pending } from "../ui";
import { GetReady } from "./GetReady";

const PROCESSING_POLL_MS = 10_000;
const SEARCH_DELAY_MS = 250;
const MIN_QUERY_LENGTH = 2;

export function LessonsPage({ me, reloadMe }: { me: Me; reloadMe: () => Promise<void> }) {
  const lessons = useResource(api.lessons);
  const [query, setQuery] = useState("");
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = lessons.data?.some(
    (lesson) => lesson.status === "processing" || lesson.status === "recording",
  );
  usePoll(lessons.reload, waiting ? PROCESSING_POLL_MS : null);

  const plan = async () => {
    setPlanning(true);
    setError(null);
    try {
      const { id } = await api.planLesson(null);
      go(`/lessons/${id}`);
    } catch (cause) {
      setError(errorMessage(cause));
      setPlanning(false);
    }
  };

  const searching = query.trim().length >= MIN_QUERY_LENGTH;
  const planned = (lessons.data ?? []).filter((lesson) => lesson.status === "planned").toReversed();
  const past = (lessons.data ?? []).filter((lesson) => lesson.status !== "planned");
  const ready = me.standingConsent && me.partner?.standingConsent && past.length > 0;
  const empty = lessons.data?.length === 0;

  return (
    <>
      <PageHeader title="Lessons">
        {me.partner && (
          <button type="button" className="button primary" disabled={planning} onClick={() => void plan()}>
            Plan next lesson
          </button>
        )}
      </PageHeader>
      <ErrorText>{error}</ErrorText>
      {lessons.data && !ready && (
        <GetReady
          me={me}
          reloadMe={reloadMe}
          hasPlan={planned.length > 0}
          hasRecording={past.length > 0}
          onPlan={() => void plan()}
        />
      )}
      {/* With no lessons the checklist above is the whole page: nothing to search or list. */}
      {!empty && (
        <input
          className="input"
          type="search"
          placeholder="Search what was said, notes and plans"
          aria-label="Search lessons"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {searching ? (
        <SearchResults key={query.trim()} query={query.trim()} />
      ) : !lessons.data ? (
        <Pending error={lessons.error} />
      ) : empty ? null : (
        <div className="stack-lg">
          {planned.length > 0 && (
            <section className="stack-sm">
              <h2>Up next</h2>
              <p className="muted">The next call the extension records picks up the first plan.</p>
              <LessonList lessons={planned} />
            </section>
          )}
          {past.length > 0 && (
            <section className="stack-sm">
              {planned.length > 0 && <h2>Past lessons</h2>}
              <LessonList lessons={past} />
            </section>
          )}
        </div>
      )}
    </>
  );
}

function LessonList({ lessons }: { lessons: LessonSummary[] }) {
  return (
    <ul className="list">
      {lessons.map((lesson) => {
        const status = LESSON_STATUS[lesson.status];
        const length = formatLength(lesson.audioDurationMs);
        const planned = lesson.status === "planned";
        return (
          <li key={lesson.id}>
            <Link href={`/lessons/${lesson.id}`} className="list-row">
              <span className="list-main">
                <strong>{lesson.title ?? (planned ? "Untitled plan" : formatDate(lesson.startedAt))}</strong>
                <span className="muted">
                  {planned
                    ? `Planned ${formatDate(lesson.startedAt)}`
                    : `${lesson.title ? `${formatDate(lesson.startedAt)} · ` : ""}${formatTime(lesson.startedAt)}`}
                  {length && ` · ${length}`}
                  {!planned && !lesson.hasAudio && " · no audio"}
                </span>
                {lesson.agenda.length > 0 && <span className="muted">{lesson.agenda.join(" · ")}</span>}
              </span>
              {!planned && <span className="muted">{count(lesson.annotationCount, "note")}</span>}
              <Badge tone={status.tone}>{status.label}</Badge>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Keyed by the query, so each query starts a fresh, debounced request. */
function SearchResults({ query }: { query: string }) {
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      api.search(query).then(
        (found) => live && setHits(found),
        (cause: unknown) => live && setError(errorMessage(cause)),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  if (!hits) return <Pending error={error} />;
  if (hits.length === 0) return <Empty title={`Nothing matches “${query}”`} />;
  return (
    <ul className="list">
      {hits.map((hit, index) => (
        <li key={`${hit.kind}-${hit.lineId ?? hit.lessonId}-${index}`}>
          <Link
            href={`/lessons/${hit.lessonId}${hit.lineId ? `?line=${hit.lineId}` : ""}`}
            className="list-row"
          >
            <span className="list-main">
              <span>{hit.text}</span>
              <span className="muted">
                {hit.lessonTitle ? `${hit.lessonTitle} · ` : ""}
                {formatDate(hit.lessonStartedAt)}
              </span>
            </span>
            <Badge tone={SEARCH_KIND[hit.kind].tone}>{SEARCH_KIND[hit.kind].label}</Badge>
          </Link>
        </li>
      ))}
    </ul>
  );
}
