import { sql } from "drizzle-orm";
import { check, index, integer, real, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import type {
  AgendaKind,
  AnnotationSource,
  AnnotationType,
  Difficulty,
  LessonStatus,
  RecordingConsent,
  Role,
  Rubric,
  RunStatus,
  ScoredWord,
  ScoreStatus,
  SuggestionStatus,
  Topic,
} from "@verbatim/contract";

// Times are Unix milliseconds unless a comment says otherwise.

/** A person who signs in with the Google account that has their email. */
export const users = sqliteTable(
  "users",
  {
    id: text().primaryKey(),
    email: text().notNull().unique(),
    name: text().notNull(),
    sessionVersion: integer("session_version").notNull().default(0),
    /** Chosen once, at onboarding. */
    role: text().$type<Role>(),
    /** Set on both people of a pair, each pointing at the other. */
    partnerId: text("partner_id"),
    /** The user's answer to recording their lessons; null until they answer. */
    recordingConsent: text("recording_consent").$type<RecordingConsent>(),
    /** Cleared when someone redeems it. */
    inviteCode: text("invite_code").unique(),
    /** The Google profile photo URL, refreshed at each sign-in. */
    picture: text(),
    /**
     * Set when the person deleted their account. The row stays as a nameless
     * stand-in so the lessons their partner keeps still name a tutor and a student.
     */
    deletedAt: integer("deleted_at"),
  },
  (table) => [check("email_lowercase", sql`${table.email} = lower(${table.email})`)],
);

/** Counts failed bearer tokens per address. Times are Unix seconds. */
export const loginAttempts = sqliteTable("login_attempts", {
  key: text().primaryKey(),
  attempts: integer().notNull(),
  windowStart: integer("window_start").notNull(),
  lockedUntil: integer("locked_until").notNull().default(0),
});

/** A token the extension holds. Only its SHA-256 is stored. */
export const apiTokens = sqliteTable(
  "api_tokens",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at"),
  },
  (table) => [index("api_tokens_user").on(table.userId)],
);

export const lessons = sqliteTable(
  "lessons",
  {
    id: text().primaryKey(),
    tutorId: text("tutor_id")
      .notNull()
      .references(() => users.id),
    studentId: text("student_id")
      .notNull()
      .references(() => users.id),
    title: text(),
    /** For a planned lesson, when it was planned; overwritten when the call starts. */
    startedAt: integer("started_at").notNull(),
    endedAt: integer("ended_at"),
    status: text().$type<LessonStatus>().notNull(),
    /** The R2 key of the lesson recording. */
    audioKey: text("audio_key"),
    audioType: text("audio_type"),
    audioDurationMs: integer("audio_duration_ms"),
    /** Milliseconds from the lesson start to the first recorded sample. */
    audioOffsetMs: integer("audio_offset_ms"),
    /** Consent as it stood when the lesson started. */
    consentTutor: integer("consent_tutor", { mode: "boolean" }).notNull(),
    consentStudent: integer("consent_student", { mode: "boolean" }).notNull(),
  },
  (table) => [
    index("lessons_tutor").on(table.tutorId, table.startedAt),
    index("lessons_student").on(table.studentId, table.startedAt),
  ],
);

/** What a pair means to cover in a lesson: a topic to talk about or a passage to read aloud. */
export const agendaItems = sqliteTable(
  "agenda_items",
  {
    id: text().primaryKey(),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    kind: text().$type<AgendaKind>().notNull(),
    /** The topic, or the reading's title. */
    text: text().notNull(),
    /** The reading passage; null for a topic. */
    body: text(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("agenda_items_lesson").on(table.lessonId)],
);

/** One Meet caption line. Lines are never edited, so annotation ranges stay valid. */
export const lines = sqliteTable(
  "lines",
  {
    id: text().primaryKey(),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    speakerId: text("speaker_id"),
    speakerLabel: text("speaker_label"),
    text: text().notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    /** The extension's sequence number; a resent line is skipped. */
    ord: integer().notNull(),
  },
  (table) => [unique("lines_lesson_ord").on(table.lessonId, table.ord)],
);

export const annotations = sqliteTable(
  "annotations",
  {
    id: text().primaryKey(),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    lineId: text("line_id")
      .notNull()
      .references(() => lines.id, { onDelete: "cascade" }),
    type: text().$type<AnnotationType>().notNull(),
    note: text().notNull(),
    /** The wording the student should have said instead of the noted words. */
    correction: text(),
    /** Both null for a note on the whole line. */
    charStart: integer("char_start"),
    charEnd: integer("char_end"),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    source: text().$type<AnnotationSource>().notNull(),
    createdAt: integer("created_at").notNull(),
    /** The author's recording of how to say it; both are null without one. */
    modelAudioKey: text("model_audio_key"),
    modelDurationMs: integer("model_duration_ms"),
  },
  (table) => [index("annotations_lesson").on(table.lessonId)],
);

/** The SM-2 state of one annotation, studied by the lesson's student. */
export const cards = sqliteTable(
  "cards",
  {
    id: text().primaryKey(),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    annotationId: text("annotation_id")
      .notNull()
      .unique()
      .references(() => annotations.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => users.id),
    dueAt: integer("due_at").notNull(),
    /** Days. */
    interval: integer().notNull(),
    ease: real().notNull(),
    repetitions: integer().notNull(),
    lapses: integer().notNull(),
    lastReviewedAt: integer("last_reviewed_at"),
    lastGrade: integer("last_grade"),
  },
  (table) => [index("cards_student_due").on(table.studentId, table.dueAt)],
);

/** A take recorded against a card. */
export const retries = sqliteTable(
  "retries",
  {
    id: text().primaryKey(),
    cardId: text("card_id")
      .notNull()
      .references(() => cards.id, { onDelete: "cascade" }),
    audioKey: text("audio_key").notNull(),
    audioType: text("audio_type").notNull(),
    recordedBy: text("recorded_by")
      .notNull()
      .references(() => users.id),
    durationMs: integer("duration_ms").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("retries_card").on(table.cardId)],
);

/** OpenPronounce's reading of one retry. */
export const retryScores = sqliteTable("retry_scores", {
  retryId: text("retry_id")
    .primaryKey()
    .references(() => retries.id, { onDelete: "cascade" }),
  expectedText: text("expected_text").notNull(),
  status: text().$type<ScoreStatus>().notNull(),
  score: real(),
  transcript: text(),
  words: text({ mode: "json" }).$type<ScoredWord[]>(),
  error: text(),
  createdAt: integer("created_at").notNull(),
  completedAt: integer("completed_at"),
});

/** A take recorded at home on an agenda item, with OpenPronounce's reading of it. */
export const practiceTakes = sqliteTable(
  "practice_takes",
  {
    id: text().primaryKey(),
    agendaItemId: text("agenda_item_id")
      .notNull()
      .references(() => agendaItems.id, { onDelete: "cascade" }),
    /** The reading part as it read when the take was saved; null for a topic. */
    expectedText: text("expected_text"),
    audioKey: text("audio_key").notNull(),
    audioType: text("audio_type").notNull(),
    recordedBy: text("recorded_by")
      .notNull()
      .references(() => users.id),
    durationMs: integer("duration_ms").notNull(),
    createdAt: integer("created_at").notNull(),
    /** Null when the take is not scored. */
    scoreStatus: text("score_status").$type<ScoreStatus>(),
    score: real(),
    transcript: text(),
    words: text({ mode: "json" }).$type<ScoredWord[]>(),
    error: text(),
    scoredAt: integer("scored_at"),
  },
  (table) => [index("practice_takes_item").on(table.agendaItemId)],
);

export const questions = sqliteTable("questions", {
  id: text().primaryKey(),
  topic: text().$type<Topic>().notNull(),
  difficulty: text().$type<Difficulty>().notNull(),
  prompt: text().notNull(),
  tags: text({ mode: "json" }).$type<string[]>().notNull(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** A run of transcript lines where the student answered one question. */
export const segments = sqliteTable(
  "segments",
  {
    id: text().primaryKey(),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    // No cascade: a question cited by a lesson cannot be deleted.
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id),
    startLineId: text("start_line_id").notNull(),
    endLineId: text("end_line_id").notNull(),
    startOrd: integer("start_ord").notNull(),
    endOrd: integer("end_ord").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at").notNull(),
    /** Null until the tutor writes feedback. */
    rubric: text({ mode: "json" }).$type<Rubric>(),
    rubricAuthorId: text("rubric_author_id"),
    rubricUpdatedAt: integer("rubric_updated_at"),
  },
  (table) => [index("segments_lesson").on(table.lessonId), index("segments_question").on(table.questionId)],
);

/** One WhisperX pass over a lesson recording. */
export const runs = sqliteTable(
  "runs",
  {
    id: text().primaryKey(),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    requestedBy: text("requested_by").notNull(),
    requestedAt: integer("requested_at").notNull(),
    status: text().$type<RunStatus>().notNull(),
    predictionId: text("prediction_id"),
    wordsRead: integer("words_read"),
    suggestionsCreated: integer("suggestions_created"),
    /** R2 key of the run's HeardWord[] JSON; null until complete or after the recording is replaced. */
    wordsKey: text("words_key"),
    error: text(),
    completedAt: integer("completed_at"),
  },
  (table) => [index("runs_lesson").on(table.lessonId)],
);

/** A word WhisperX flagged, waiting for the tutor to confirm or dismiss it. */
export const suggestions = sqliteTable(
  "suggestions",
  {
    id: text().primaryKey(),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    lineId: text("line_id")
      .notNull()
      .references(() => lines.id, { onDelete: "cascade" }),
    note: text().notNull(),
    charStart: integer("char_start"),
    charEnd: integer("char_end"),
    confidence: real(),
    status: text().$type<SuggestionStatus>().notNull(),
    annotationId: text("annotation_id").references(() => annotations.id, { onDelete: "set null" }),
    reviewedBy: text("reviewed_by"),
    reviewedAt: integer("reviewed_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("suggestions_lesson").on(table.lessonId)],
);
