/** Names and shapes the Worker, the site and the extension all use. */

export const ROLES = ["tutor", "student"] as const;
export type Role = (typeof ROLES)[number];

export const LESSON_STATUSES = ["recording", "processing", "ready", "incomplete"] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];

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

/** Only these notes ask the student to say something again. */
export const RETRY_TYPES: readonly AnnotationType[] = ["pronunciation", "filler"];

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
  | { type: "verbatim:ping" };

export type ExtensionReply = { ok: true; extensionVersion: string } | { ok: false; error: string };

export type Partner = { id: string; name: string; role: Role | null };

export type Me = {
  id: string;
  name: string;
  email: string;
  role: Role | null;
  standingConsent: boolean;
  inviteCode: string | null;
  partner: Partner | null;
};

export type LessonSummary = {
  id: string;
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
  charStart: number | null;
  charEnd: number | null;
  authorId: string;
  authorName: string | null;
  isOwn: boolean;
  source: AnnotationSource;
  createdAt: number;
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

export type Review = {
  lesson: {
    id: string;
    startedAt: number;
    endedAt: number | null;
    status: LessonStatus;
    tutorId: string;
    studentId: string;
    tutorName: string | null;
    studentName: string | null;
    viewerId: string;
    viewerRole: Role;
  };
  audio: AudioRef | null;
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
    charStart: number | null;
    charEnd: number | null;
    authorName: string | null;
    source: AnnotationSource;
    createdAt: number;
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

export type ApiToken = { id: string; name: string; createdAt: number; lastUsedAt: number | null };
export type IssuedToken = ApiToken & { token: string };
