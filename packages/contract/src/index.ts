/** Names and shapes the Worker, the site and the extension all use. */

export const ROLES = ["tutor", "student"] as const;
export type Role = (typeof ROLES)[number];

/** A planned lesson holds an agenda and becomes `recording` when the pair's next call starts. */
export const LESSON_STATUSES = ["planned", "recording", "processing", "ready", "incomplete"] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];

/** A topic is a line to talk about; a reading is a passage the student reads aloud. */
export const AGENDA_KINDS = ["topic", "reading"] as const;
export type AgendaKind = (typeof AGENDA_KINDS)[number];

export const MAX_TITLE_LENGTH = 120;
export const MAX_TOPIC_LENGTH = 300;
/** About a page of text: long enough for a reading, short enough to align in the browser. */
export const MAX_READING_LENGTH = 6000;

export const ANNOTATION_TYPES = [
  "pronunciation",
  "grammar",
  "word-choice",
  "filler",
  "interview-structure",
  "technical",
] as const;
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

export type AnnotationSource = "tutor" | "auto";

/** These notes ask the student to say the words again even without a correction. */
export const RETRY_TYPES: readonly AnnotationType[] = ["pronunciation", "filler"];

/** Longest text OpenPronounce scores against one take. */
export const MAX_SCORED_TEXT_LENGTH = 600;

/** WhisperX scores below this mark a word as unclearly said. */
export const UNCLEAR_WORD_SCORE = 0.35;

/** A correction is a phrase the student says in one take, so it stays short. */
export const MAX_CORRECTION_LENGTH = MAX_SCORED_TEXT_LENGTH;

/** A model take says one note's words, so the recorder stops itself at this length. */
export const MAX_MODEL_TAKE_MS = 30_000;

/** A practice take reads one part of a reading or talks about a topic. */
export const MAX_PRACTICE_MS = 180_000;

/** Joins pieces with spaces into runs no longer than the limit; a longer piece stays whole. */
function pack(pieces: string[], limit: number): string[] {
  const runs: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const joined = current === "" ? piece : `${current} ${piece}`;
    if (joined.length <= limit) {
      current = joined;
    } else {
      if (current !== "") runs.push(current);
      current = piece;
    }
  }
  if (current !== "") runs.push(current);
  return runs;
}

function fitted(text: string, split: (text: string) => string[]): string[] {
  return text.length <= MAX_SCORED_TEXT_LENGTH ? [text] : pack(split(text), MAX_SCORED_TEXT_LENGTH);
}

const sentencesOf = (text: string): string[] =>
  (text.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|$)/gu) ?? [text])
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "")
    .flatMap((sentence) => fitted(sentence, (long) => long.split(" ")));

/**
 * A reading in the parts a student records one at a time: its paragraphs, with
 * a paragraph too long to score packed into runs of whole sentences.
 */
export function readingParts(body: string): string[] {
  return body
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.replaceAll(/\s+/gu, " ").trim())
    .filter((paragraph) => paragraph !== "")
    .flatMap((paragraph) => fitted(paragraph, sentencesOf));
}

/** A note asks for a recorded take when it is about sound, or when it proposes wording to say. */
export const takesRetry = (note: { type: AnnotationType; correction: string | null }) =>
  RETRY_TYPES.includes(note.type) || note.correction !== null;

export const TOPICS = ["algorithms", "system-design", "behavioral", "fundamentals"] as const;
export type Topic = (typeof TOPICS)[number];

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const RUBRIC_RATINGS = ["strong", "developing", "needs-work"] as const;
export type RubricRating = (typeof RUBRIC_RATINGS)[number];

export const RUBRIC_DIMENSIONS = ["structure", "conciseness", "tradeoffs", "vocabulary"] as const;
export type RubricDimension = (typeof RUBRIC_DIMENSIONS)[number];

export type RubricEntry = { rating?: RubricRating; note?: string };
export type Rubric = Record<RubricDimension, RubricEntry>;

export const RUN_STATUSES = ["queued", "transcribing", "scoring", "complete", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export type SuggestionStatus = "pending" | "confirmed" | "dismissed";
export type ScoreStatus = "scoring" | "complete" | "failed";

/** One word OpenPronounce heard differently from the expected text. */
export type ScoredWord = { word: string; expected: string; heard: string; confidence: number };

/** Caption lines one append call may carry. */
export const MAX_LINES_PER_APPEND = 50;

/** A caption the extension considers final and no longer editable. */
export type CaptionLine = {
  /** Unique position within the lesson, used to make uploads idempotent. */
  order: number;
  text: string;
  /** Milliseconds since capture started. The recording uses the same clock. */
  startMs: number;
  endMs: number;
  /** Speaker name exactly as Meet rendered it, when one was shown. */
  speakerLabel?: string;
};

/** The ID Chrome derives from the manifest `key` in apps/extension/wxt.config.ts. */
export const EXTENSION_ID = "lekedgolgpdocenlpjgmmcbmgphjmjje";

/** What the site sends the extension through `chrome.runtime.sendMessage`. */
export type ExtensionMessage =
  | {
      type: "verbatim:connect";
      /** An API token. The sender's origin becomes the API origin. */
      token: string;
      account?: string | null;
    }
  | { type: "verbatim:ping" }
  /** Opens the extension's page that asks for the microphone. */
  | { type: "verbatim:allowMicrophone" };

export type ExtensionReply = { ok: true; extensionVersion: string } | { ok: false; error: string };

export type MicrophoneState = "granted" | "prompt" | "denied" | "unknown";

/** The ping reply: what the setup checklist needs to know about this browser. */
export type ExtensionStatus =
  | {
      ok: true;
      extensionVersion: string;
      /** The extension holds a token the server has not rejected. */
      connected: boolean;
      /** The account the token was issued to, when the site named it. */
      account: string | null;
      microphone: MicrophoneState;
    }
  | { ok: false; error: string };

/** A user's answer to recording the pair's lessons; null until they answer. Recording needs both to be "yes". */
export type RecordingConsent = "yes" | "no";

export type Partner = {
  id: string;
  name: string;
  /** The Google profile photo URL, or null to show initials. */
  picture: string | null;
  role: Role | null;
  recordingConsent: RecordingConsent | null;
};

/** Who sent an invite, and the role accepting it gives the viewer. */
export type InvitePreview = { inviter: { name: string; role: Role }; role: Role };

export type Me = {
  id: string;
  name: string;
  email: string;
  role: Role | null;
  recordingConsent: RecordingConsent | null;
  inviteCode: string | null;
  partner: Partner | null;
  picture: string | null;
  /** Lessons from a past partnership stay readable after the pair splits. */
  hasLessons: boolean;
};

export const MAX_NAME_LENGTH = 80;

/** Everything the account holds, as the export download returns it. Recordings stay on the site. */
export type AccountExport = {
  exportedAt: number;
  account: { name: string; email: string; role: Role | null };
  lessons: {
    id: string;
    title: string | null;
    startedAt: number;
    endedAt: number | null;
    status: LessonStatus;
    tutorName: string;
    studentName: string;
    agenda: { kind: AgendaKind; text: string; body: string | null }[];
    lines: { speaker: string | null; text: string; startMs: number; endMs: number }[];
    notes: {
      lineOrder: number;
      type: AnnotationType;
      note: string;
      correction: string | null;
      author: string;
      createdAt: number;
    }[];
  }[];
  cards: { lessonId: string; note: string; dueAt: number; repetitions: number; lastGrade: number | null }[];
  takes: { kind: "practice" | "retry"; durationMs: number; score: number | null; createdAt: number }[];
};

export type LessonSummary = {
  id: string;
  title: string | null;
  /** The topic and reading titles, in agenda order. */
  agenda: string[];
  startedAt: number;
  endedAt: number | null;
  status: LessonStatus;
  hasAudio: boolean;
  audioDurationMs: number | null;
  annotationCount: number;
  partnerName: string | null;
  viewerRole: Role;
};

export type AudioRef = { url: string; durationMs: number | null; offsetMs: number };

/** A word WhisperX heard in the recording, timed on the lesson clock. */
export type HeardWord = { word: string; startMs: number; endMs: number; score: number | null };

/** The tutor's recording of how to say a noted line. */
export type ModelTake = { url: string; durationMs: number };

export type LineView = {
  id: string;
  speakerId: string | null;
  speakerLabel: string | null;
  speakerName: string | null;
  text: string;
  startMs: number;
  endMs: number;
  order: number;
};

export type AnnotationView = {
  id: string;
  lineId: string;
  type: AnnotationType;
  note: string;
  /** The wording the student should have said instead of the noted words. */
  correction: string | null;
  charStart: number | null;
  charEnd: number | null;
  authorId: string;
  authorName: string | null;
  /** The viewer wrote it and can still change it: false on a read-only lesson. */
  isOwn: boolean;
  source: AnnotationSource;
  createdAt: number;
  model: ModelTake | null;
};

export type RunView = {
  id: string;
  status: RunStatus;
  requestedAt: number;
  completedAt: number | null;
  error: string | null;
  wordsRead: number | null;
  suggestionsCreated: number | null;
};

export type SuggestionView = {
  id: string;
  lineId: string;
  note: string;
  charStart: number | null;
  charEnd: number | null;
  confidence: number | null;
  createdAt: number;
};

export type QuestionView = {
  id: string;
  topic: Topic;
  difficulty: Difficulty;
  prompt: string;
  tags: string[];
};

export type Question = QuestionView & { createdAt: number; updatedAt: number; usageCount: number };

export type SegmentView = {
  id: string;
  questionId: string;
  question: QuestionView | null;
  startLineId: string;
  endLineId: string;
  startOrder: number;
  endOrder: number;
  createdAt: number;
  rubric: (Rubric & { authorName: string | null; updatedAt: number }) | null;
};

export type AgendaItemView = {
  id: string;
  kind: AgendaKind;
  /** The topic, or the reading's title. */
  text: string;
  /** The reading passage; null for a topic. */
  body: string | null;
  authorId: string;
  authorName: string | null;
  /** The viewer wrote it and can still change it: false on a read-only lesson. */
  isOwn: boolean;
  createdAt: number;
  takes: PracticeTakeView[];
};

/** A take recorded at home on an agenda item, oldest first. */
export type PracticeTakeView = {
  id: string;
  url: string;
  /** The reading part the take reads; null for a topic. */
  expectedText: string | null;
  durationMs: number;
  recordedBy: string;
  createdAt: number;
  /** Null for a topic take, or when no scorer is configured. */
  score: ScoreView | null;
};

export type Review = {
  lesson: {
    id: string;
    title: string | null;
    startedAt: number;
    endedAt: number | null;
    status: LessonStatus;
    tutorId: string;
    studentId: string;
    tutorName: string | null;
    studentName: string | null;
    viewerId: string;
    viewerRole: Role;
    /** From a past partnership: readable, and only the student's own study (grades, retries, takes) can change. */
    readOnly: boolean;
  };
  audio: AudioRef | null;
  /** JSON HeardWord[] of the latest complete analysis; null when none. */
  heardWordsUrl: string | null;
  agenda: AgendaItemView[];
  lines: LineView[];
  annotations: AnnotationView[];
  /** Null for the student, who sees neither runs nor unconfirmed suggestions. */
  analysis: {
    run: RunView | null;
    suggestions: SuggestionView[];
    confirmedCount: number;
    dismissedCount: number;
  } | null;
  segments: SegmentView[];
};

export type ScoreView = {
  status: ScoreStatus;
  expectedText: string;
  score: number | null;
  transcript: string | null;
  words: ScoredWord[];
  error: string | null;
};

export type RetryView = {
  id: string;
  url: string;
  durationMs: number;
  createdAt: number;
  recordedBy: string;
  score: ScoreView | null;
};

export type DueCard = {
  id: string;
  dueAt: number;
  interval: number;
  ease: number;
  repetitions: number;
  lapses: number;
  lastReviewedAt: number | null;
  lastGrade: number | null;
  annotation: {
    id: string;
    type: AnnotationType;
    note: string;
    correction: string | null;
    charStart: number | null;
    charEnd: number | null;
    authorName: string | null;
    source: AnnotationSource;
    createdAt: number;
    model: ModelTake | null;
  };
  line: { text: string; startMs: number; endMs: number; speakerName: string | null };
  lesson: { id: string; startedAt: number; audio: AudioRef | null };
  retries: RetryView[];
};

export type ReviewQueue = {
  due: DueCard[];
  upcoming: { total: number; withinWeek: number; nextDueAt: number | null };
};

export type LessonTrend = {
  id: string;
  startedAt: number;
  status: LessonStatus;
  spanMs: number;
  lineCount: number;
  totalWords: number;
  studentWords: number;
  wordsPerMinute: number | null;
  annotationCount: number;
  annotationsByType: Partial<Record<AnnotationType, number>>;
  fillerCount: number;
  fillerPer100Words: number | null;
};

export type TermOccurrence = {
  annotationId: string;
  lessonId: string;
  lessonStartedAt: number;
  type: AnnotationType;
  note: string;
  lineText: string | null;
  anchored: boolean;
};

export type RecurringTerm = {
  term: string;
  count: number;
  lessonCount: number;
  types: AnnotationType[];
  lastSeenAt: number;
  anchoredCount: number;
  occurrences: TermOccurrence[];
};

export type Trends = {
  student: { id: string; name: string } | null;
  viewerRole: Role | null;
  lessons: LessonTrend[];
  recurring: RecurringTerm[];
  totals: {
    lessonCount: number;
    lessonsWithTranscript: number;
    annotationCount: number;
    totalWords: number;
    fillerCount: number;
  };
};

export const SEARCH_KINDS = ["title", "agenda", "line", "note"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/** A stretch of a past lesson that matched a search. */
export type SearchHit = {
  kind: SearchKind;
  lessonId: string;
  lessonTitle: string | null;
  lessonStartedAt: number;
  /** The line to open at; null for a title or agenda match. */
  lineId: string | null;
  text: string;
};

export type ApiToken = { id: string; name: string; createdAt: number; lastUsedAt: number | null };
export type IssuedToken = ApiToken & { token: string };
