import type {
  AnnotationType,
  Difficulty,
  LessonStatus,
  RubricDimension,
  RubricRating,
  RunStatus,
  SearchKind,
  Topic,
} from "@verbatim/contract";

/** A label colour from tokens.css. */
export type Tone = "green" | "yellow" | "orange" | "red" | "purple" | "blue" | "neutral";

type Label = { label: string; tone: Tone; hint?: string };

export const NOTE_TYPES: Record<AnnotationType, Label> = {
  pronunciation: {
    label: "Pronunciation",
    tone: "purple",
    hint: "A sound, stress or ending that did not land",
  },
  grammar: { label: "Grammar", tone: "blue", hint: "Tense, agreement, articles" },
  "word-choice": {
    label: "Word choice",
    tone: "green",
    hint: "Understandable, but not what a native speaker would say",
  },
  filler: { label: "Filler", tone: "yellow", hint: "Um, eh, like, you know" },
  "interview-structure": {
    label: "Interview structure",
    tone: "orange",
    hint: "How the answer was framed, not the English",
  },
  technical: { label: "Technical", tone: "red", hint: "The engineering content of the answer" },
};

export const LESSON_STATUS: Record<LessonStatus, Label> = {
  planned: { label: "Planned", tone: "blue" },
  recording: { label: "Recording", tone: "red" },
  processing: { label: "Processing", tone: "yellow" },
  ready: { label: "Ready", tone: "green" },
  incomplete: { label: "Incomplete", tone: "neutral" },
};

export const SEARCH_KIND: Record<SearchKind, Label> = {
  title: { label: "Title", tone: "neutral" },
  agenda: { label: "Plan", tone: "blue" },
  line: { label: "Said", tone: "green" },
  note: { label: "Note", tone: "purple" },
};

export const TOPIC: Record<Topic, Label> = {
  algorithms: { label: "Algorithms", tone: "blue" },
  "system-design": { label: "System design", tone: "purple" },
  behavioral: { label: "Behavioural", tone: "green" },
  fundamentals: { label: "Fundamentals", tone: "orange" },
};

export const DIFFICULTY: Record<Difficulty, Label> = {
  easy: { label: "Easy", tone: "green" },
  medium: { label: "Medium", tone: "yellow" },
  hard: { label: "Hard", tone: "red" },
};

export const RATING: Record<RubricRating, Label> = {
  strong: { label: "Strong", tone: "green" },
  developing: { label: "Developing", tone: "yellow" },
  "needs-work": { label: "Needs work", tone: "red" },
};

export const DIMENSION: Record<RubricDimension, { label: string; hint: string }> = {
  structure: {
    label: "Answer structure",
    hint: "Did the answer have a shape: situation, action, result, or did it start in the middle?",
  },
  conciseness: {
    label: "Concise framing",
    hint: "Did the first sentence frame the problem, or did it wander before landing?",
  },
  tradeoffs: {
    label: "Trade-off discussion",
    hint: "Were the costs of the chosen approach named, not only its benefits?",
  },
  vocabulary: {
    label: "Technical vocabulary",
    hint: "The engineering words an interviewer expects, used accurately.",
  },
};

export const RUN_STATUS: Record<RunStatus, string> = {
  queued: "Starting…",
  transcribing: "Listening to the recording…",
  scoring: "Reading the transcript…",
  complete: "Finished",
  failed: "Did not finish",
};

export const isRunActive = (status: RunStatus) =>
  status === "queued" || status === "transcribing" || status === "scoring";

/** The four grade buttons and the SM-2 grade each records. */
export const GRADES = [
  { grade: 2, key: "1", label: "Again", hint: "Could not say it. Back tomorrow." },
  { grade: 3, key: "2", label: "Hard", hint: "Got there, but it took work." },
  { grade: 4, key: "3", label: "Good", hint: "Said it with a little hesitation." },
  { grade: 5, key: "4", label: "Easy", hint: "Came out clean first time." },
] as const;

export function scoreTone(score: number): Tone {
  if (score >= 80) return "green";
  if (score >= 55) return "yellow";
  return "orange";
}
