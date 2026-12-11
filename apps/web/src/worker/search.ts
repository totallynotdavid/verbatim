import { and, desc, eq, ne, or, sql, type SQLWrapper } from "drizzle-orm";
import type { SearchHit } from "@verbatim/contract";
import type { Db } from "./db/client";
import { agendaItems, annotations, lessons, lines } from "./db/schema";
import { Refused } from "./errors";
import type { User } from "./users";

export const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;
/** Hits per kind; the page shows the newest lessons first. */
const MAX_HITS_PER_KIND = 20;

/** A LIKE pattern that matches the query literally, ignoring ASCII case. */
function containing(column: SQLWrapper, query: string) {
  const escaped = query.replace(/[\\%_]/g, (char) => `\\${char}`);
  return sql`${column} like ${`%${escaped}%`} escape '\\'`;
}

/** Finds the words in the user's lessons: what was said, the notes on it, and the agendas. */
export async function searchLessons(db: Db, user: User, rawQuery: string): Promise<SearchHit[]> {
  const query = rawQuery.trim();
  if (query.length < MIN_QUERY_LENGTH) {
    throw new Refused(`Search for at least ${MIN_QUERY_LENGTH} characters`);
  }
  if (query.length > MAX_QUERY_LENGTH) {
    throw new Refused(`Search for at most ${MAX_QUERY_LENGTH} characters`);
  }
  const mine = or(eq(lessons.tutorId, user.id), eq(lessons.studentId, user.id));
  const lesson = { lessonId: lessons.id, lessonTitle: lessons.title, lessonStartedAt: lessons.startedAt };

  const [titleRows, agendaRows, lineRows, noteRows] = await Promise.all([
    db
      .select({ ...lesson, text: lessons.title })
      .from(lessons)
      .where(and(mine, containing(lessons.title, query)))
      .orderBy(desc(lessons.startedAt))
      .limit(MAX_HITS_PER_KIND),
    db
      .select({ ...lesson, text: agendaItems.text, body: agendaItems.body })
      .from(agendaItems)
      .innerJoin(lessons, eq(lessons.id, agendaItems.lessonId))
      .where(and(mine, or(containing(agendaItems.text, query), containing(agendaItems.body, query))))
      .orderBy(desc(lessons.startedAt))
      .limit(MAX_HITS_PER_KIND),
    db
      .select({ ...lesson, lineId: lines.id, text: lines.text })
      .from(lines)
      .innerJoin(lessons, eq(lessons.id, lines.lessonId))
      .where(and(mine, ne(lessons.status, "planned"), containing(lines.text, query)))
      .orderBy(desc(lessons.startedAt), lines.ord)
      .limit(MAX_HITS_PER_KIND),
    db
      .select({
        ...lesson,
        lineId: annotations.lineId,
        note: annotations.note,
        correction: annotations.correction,
      })
      .from(annotations)
      .innerJoin(lessons, eq(lessons.id, annotations.lessonId))
      .where(and(mine, or(containing(annotations.note, query), containing(annotations.correction, query))))
      .orderBy(desc(lessons.startedAt), annotations.createdAt)
      .limit(MAX_HITS_PER_KIND),
  ]);

  const needle = query.toLowerCase();
  const hits: SearchHit[] = [
    ...titleRows.map(({ text, ...row }) => ({
      ...row,
      kind: "title" as const,
      lineId: null,
      text: text ?? "",
    })),
    ...agendaRows.map(({ text, body, ...row }) => ({
      ...row,
      kind: "agenda" as const,
      lineId: null,
      text: text.toLowerCase().includes(needle) || body === null ? text : excerpt(body, needle),
    })),
    ...lineRows.map((row) => ({ ...row, kind: "line" as const })),
    ...noteRows.map(({ note, correction, ...row }) => ({
      ...row,
      kind: "note" as const,
      text: correction !== null && !note.toLowerCase().includes(needle) ? correction : note,
    })),
  ];
  return hits.toSorted((a, b) => b.lessonStartedAt - a.lessonStartedAt);
}

/** About a sentence of a long passage around the first match. */
function excerpt(text: string, needle: string): string {
  const at = Math.max(0, text.toLowerCase().indexOf(needle));
  const start = Math.max(0, at - 60);
  const end = Math.min(text.length, at + needle.length + 60);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}
