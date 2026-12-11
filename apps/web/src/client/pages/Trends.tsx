import { ANNOTATION_TYPES, type LessonTrend, type RecurringTerm } from "@verbatim/contract";
import { api } from "../lib/api";
import { count, formatDate } from "../lib/format";
import { NOTE_TYPES } from "../lib/labels";
import { useResource } from "../lib/useResource";
import { Badge, Empty, Link, PageHeader, Pending } from "../ui";

export function TrendsPage() {
  const trends = useResource(api.trends);
  if (!trends.data) {
    return (
      <>
        <PageHeader title="Trends" />
        <Pending error={trends.error} />
      </>
    );
  }
  const { totals, lessons, recurring } = trends.data;
  const student = trends.data.viewerRole === "tutor" ? (trends.data.student?.name ?? "Student") : "Your";

  return (
    <>
      <PageHeader title="Trends" />
      {totals.lessonCount === 0 ? (
        <Empty title="Nothing to compare yet">
          <p className="muted">Trends appear after the first lesson with a transcript.</p>
        </Empty>
      ) : (
        <div className="stack-lg">
          <dl className="stats">
            <Stat label="Lessons" value={totals.lessonCount} />
            <Stat label="Words spoken" value={totals.totalWords} />
            <Stat label="Notes" value={totals.annotationCount} />
            <Stat label="Fillers" value={totals.fillerCount} />
          </dl>
          <LessonTable lessons={lessons} student={student} />
          <Recurring terms={recurring} />
        </div>
      )}
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value.toLocaleString()}</dd>
    </div>
  );
}

function LessonTable({ lessons, student }: { lessons: LessonTrend[]; student: string }) {
  const types = ANNOTATION_TYPES.filter((type) => lessons.some((lesson) => lesson.annotationsByType[type]));
  return (
    <section className="stack-sm">
      <h2>Lesson by lesson</h2>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Lesson</th>
              <th scope="col" className="num">
                {student === "Your" ? "Your words" : `${student}'s words`}
              </th>
              <th scope="col" className="num">
                Words/min
              </th>
              <th scope="col" className="num">
                Fillers per 100 words
              </th>
              {types.map((type) => (
                <th key={type} scope="col" className="num">
                  {NOTE_TYPES[type].label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lessons.map((lesson) => (
              <tr key={lesson.id}>
                <th scope="row">
                  <Link href={`/lessons/${lesson.id}`}>{formatDate(lesson.startedAt)}</Link>
                </th>
                <td className="num">{lesson.studentWords.toLocaleString()}</td>
                <td className="num">
                  {lesson.wordsPerMinute === null ? "–" : Math.round(lesson.wordsPerMinute)}
                </td>
                <td className="num">
                  {lesson.fillerPer100Words === null ? "–" : lesson.fillerPer100Words.toFixed(1)}
                </td>
                {types.map((type) => (
                  <td key={type} className="num">
                    {lesson.annotationsByType[type] ?? 0}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Recurring({ terms }: { terms: RecurringTerm[] }) {
  return (
    <section className="stack-sm">
      <h2>Comes up again</h2>
      {terms.length === 0 ? (
        <p className="muted">No word has been noted in more than one lesson yet.</p>
      ) : (
        <ul className="list">
          {terms.map((term) => (
            <li key={term.term} className="list-row align-start">
              <details className="list-main">
                <summary>
                  <strong>{term.term}</strong>{" "}
                  <span className="muted">
                    {count(term.count, "note")} in {count(term.lessonCount, "lesson")}, last{" "}
                    {formatDate(term.lastSeenAt)}
                  </span>
                </summary>
                <ul className="stack-sm occurrences">
                  {term.occurrences.map((occurrence) => (
                    <li key={occurrence.annotationId}>
                      <Link href={`/lessons/${occurrence.lessonId}`}>
                        {formatDate(occurrence.lessonStartedAt)}
                      </Link>
                      {occurrence.lineText && <q className="muted"> {occurrence.lineText}</q>}
                      {occurrence.note && <p>{occurrence.note}</p>}
                    </li>
                  ))}
                </ul>
              </details>
              <span className="row wrap">
                {term.types.map((type) => (
                  <Badge key={type} tone={NOTE_TYPES[type].tone}>
                    {NOTE_TYPES[type].label}
                  </Badge>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
