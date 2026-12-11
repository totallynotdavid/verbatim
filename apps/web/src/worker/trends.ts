import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import type { AnnotationType, LessonTrend, RecurringTerm, TermOccurrence, Trends } from "@verbatim/contract";
import type { Db } from "./db/client";
import { annotations, lessons, lines, users } from "./db/schema";
import type { User } from "./users";

/** Terms shown in the recurring list, most frequent first. */
const MAX_TERMS = 30;
/** Example notes kept per term, so a term can be traced back. */
const MAX_OCCURRENCES_PER_TERM = 6;
/** Longer than this is a sentence-length note, not a flagged word or sound. */
const MAX_TERM_LENGTH = 60;

/**
 * A quoted span inside a note: `'th'`, `"much faster"`. The quote has to sit
 * on a word boundary, so the apostrophes in "don't" cannot pair up.
 */
const QUOTED_TERM = /(?<![\p{L}\p{N}])["“‘']([^"”“‘'\n]{1,60})["”’'](?![\p{L}\p{N}])/gu;

const wordCount = (text: string) => text.split(/\s+/).filter((word) => word.length > 0).length;

/** Lowercases and strips edge punctuation so "Month." and "month" group together. */
function normalizeTerm(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}-]+/u, "")
    .replace(/[^\p{L}\p{N}-]+$/u, "");
}

/**
 * The words a note flagged. An anchored note names its range of the line. A
 * line-level note falls back to the spans its text quotes, then to the note
 * itself cut to a phrase, which groups repeats of the same note.
 */
function termsFor(
  annotation: { note: string; charStart: number | null; charEnd: number | null },
  lineText: string | undefined,
): string[] {
  if (lineText !== undefined && annotation.charStart !== null && annotation.charEnd !== null) {
    const anchored = normalizeTerm(lineText.slice(annotation.charStart, annotation.charEnd));
    return anchored === "" ? [] : [anchored];
  }
  const quoted = [...annotation.note.matchAll(QUOTED_TERM)]
    .map((match) => normalizeTerm(match[1] ?? ""))
    .filter((term) => term !== "");
  if (quoted.length > 0) return [...new Set(quoted)];

  const whole = normalizeTerm(annotation.note);
  if (whole === "") return [];
  if (whole.length <= MAX_TERM_LENGTH) return [whole];
  const cut = whole.slice(0, MAX_TERM_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  return [`${(lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`];
}

type TermEntry = Omit<RecurringTerm, "term" | "lessonCount" | "types"> & {
  lessons: Set<string>;
  types: Set<AnnotationType>;
};

/** Aggregates the viewer's lesson history. Null until the viewer is paired. */
export async function getTrends(db: Db, user: User): Promise<Trends | null> {
  if (user.partnerId === null) return null;

  const mine = and(
    or(eq(lessons.tutorId, user.id), eq(lessons.studentId, user.id)),
    ne(lessons.status, "planned"),
  );
  const myLessonIds = db.select({ id: lessons.id }).from(lessons).where(mine);
  const [lessonRows, lineRows, annotationRows, partner] = await Promise.all([
    db.select().from(lessons).where(mine).orderBy(asc(lessons.startedAt)),
    db
      .select({
        id: lines.id,
        lessonId: lines.lessonId,
        text: lines.text,
        speakerId: lines.speakerId,
        endMs: lines.endMs,
      })
      .from(lines)
      .where(inArray(lines.lessonId, myLessonIds)),
    db
      .select()
      .from(annotations)
      .where(inArray(annotations.lessonId, myLessonIds))
      .orderBy(asc(annotations.createdAt)),
    db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, user.partnerId)).get(),
  ]);

  const lineText = new Map(lineRows.map((line) => [line.id, line.text]));
  const terms = new Map<string, TermEntry>();
  const startedAt = new Map(lessonRows.map((lesson) => [lesson.id, lesson.startedAt]));

  for (const annotation of annotationRows) {
    const text = lineText.get(annotation.lineId);
    const anchored = annotation.charStart !== null && annotation.charEnd !== null;
    for (const term of termsFor(annotation, text)) {
      const entry: TermEntry = terms.get(term) ?? {
        count: 0,
        lessons: new Set(),
        types: new Set(),
        lastSeenAt: 0,
        anchoredCount: 0,
        occurrences: [],
      };
      entry.count += 1;
      entry.lessons.add(annotation.lessonId);
      entry.types.add(annotation.type);
      entry.lastSeenAt = Math.max(entry.lastSeenAt, annotation.createdAt);
      if (anchored) entry.anchoredCount += 1;
      if (entry.occurrences.length < MAX_OCCURRENCES_PER_TERM) {
        entry.occurrences.push({
          annotationId: annotation.id,
          lessonId: annotation.lessonId,
          lessonStartedAt: startedAt.get(annotation.lessonId) ?? 0,
          type: annotation.type,
          note: annotation.note,
          lineText: text ?? null,
          anchored,
        } satisfies TermOccurrence);
      }
      terms.set(term, entry);
    }
  }

  const lessonTrends = lessonRows.map((lesson): LessonTrend => {
    const own = lineRows.filter((line) => line.lessonId === lesson.id);
    const notes = annotationRows.filter((annotation) => annotation.lessonId === lesson.id);
    let totalWords = 0;
    let studentWords = 0;
    let lastEndMs = 0;
    for (const line of own) {
      const count = wordCount(line.text);
      totalWords += count;
      if (line.speakerId === lesson.studentId) studentWords += count;
      lastEndMs = Math.max(lastEndMs, line.endMs);
    }
    // The span runs to the last caption, so dead air after the talk does not drag the pace down.
    const spanMs =
      lastEndMs > 0 ? lastEndMs : lesson.endedAt === null ? 0 : lesson.endedAt - lesson.startedAt;
    const byType: Partial<Record<AnnotationType, number>> = {};
    for (const note of notes) byType[note.type] = (byType[note.type] ?? 0) + 1;
    const fillerCount = byType.filler ?? 0;
    return {
      id: lesson.id,
      startedAt: lesson.startedAt,
      status: lesson.status,
      spanMs,
      lineCount: own.length,
      totalWords,
      studentWords,
      wordsPerMinute: spanMs > 0 && totalWords > 0 ? (totalWords / spanMs) * 60_000 : null,
      annotationCount: notes.length,
      annotationsByType: byType,
      fillerCount,
      // Per 100 words: a slow lesson should not make the habit look better.
      fillerPer100Words: totalWords > 0 ? (fillerCount / totalWords) * 100 : null,
    };
  });

  const recurring = [...terms.entries()]
    .map(([term, entry]): RecurringTerm => ({
      term,
      count: entry.count,
      lessonCount: entry.lessons.size,
      types: [...entry.types],
      lastSeenAt: entry.lastSeenAt,
      anchoredCount: entry.anchoredCount,
      occurrences: entry.occurrences,
    }))
    .toSorted((a, b) => b.count - a.count || b.lessonCount - a.lessonCount || b.lastSeenAt - a.lastSeenAt)
    .slice(0, MAX_TERMS);

  const student = user.role === "student" ? { id: user.id, name: user.name } : (partner ?? null);
  return {
    student,
    viewerRole: user.role,
    lessons: lessonTrends,
    recurring,
    totals: {
      lessonCount: lessonTrends.length,
      lessonsWithTranscript: lessonTrends.filter((lesson) => lesson.totalWords > 0).length,
      annotationCount: annotationRows.length,
      totalWords: lessonTrends.reduce((sum, lesson) => sum + lesson.totalWords, 0),
      fillerCount: lessonTrends.reduce((sum, lesson) => sum + lesson.fillerCount, 0),
    },
  };
}
