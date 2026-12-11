import type {
  AgendaKind,
  AnnotationType,
  ApiToken,
  Difficulty,
  HeardWord,
  InvitePreview,
  IssuedToken,
  LessonSummary,
  Me,
  ModelTake,
  Question,
  RecordingConsent,
  Review,
  ReviewQueue,
  RetryView,
  Role,
  Rubric,
  RubricEntry,
  SearchHit,
  Topic,
  Trends,
} from "@verbatim/contract";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Fired when a request comes back 401, so the shell can show sign-in. */
export const SIGNED_OUT_EVENT = "verbatim:signed-out";

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin" };
  if (body instanceof Blob) {
    init.body = body;
    init.headers = { "Content-Type": body.type || "application/octet-stream" };
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const response = await fetch(`/api${path}`, init);
  if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(payload?.error ?? `Request failed (${response.status})`, response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export type QuestionInput = { topic: Topic; difficulty: Difficulty; prompt: string; tags: string[] };

export const api = {
  me: () => request<Me>("/me"),
  rename: (name: string) => request<void>("/me", "PATCH", { name }),
  leavePartner: () => request<void>("/me/partner/leave", "POST"),
  /** A plain link downloads it: the response is a JSON attachment. */
  exportUrl: "/api/me/export",
  deleteAccount: (confirm: string) => request<void>("/me", "DELETE", { confirm }),
  setRole: (role: Role) => request<void>("/me/role", "POST", { role }),
  setConsent: (consent: RecordingConsent) => request<void>("/me/consent", "POST", { consent }),
  createInvite: () => request<{ code: string }>("/invite", "POST"),
  acceptInvite: (code: string) => request<void>("/invite/accept", "POST", { code }),
  previewInvite: (code: string) => request<InvitePreview>(`/invite/${encodeURIComponent(code)}`),

  tokens: () => request<ApiToken[]>("/tokens"),
  issueToken: (name: string) => request<IssuedToken>("/tokens", "POST", { name }),
  revokeToken: (id: string) => request<void>(`/tokens/${id}`, "DELETE"),

  lessons: () => request<LessonSummary[]>("/lessons"),
  review: (id: string) => request<Review>(`/lessons/${id}`),
  /** Takes Review.heardWordsUrl, which names the full /api path. */
  heardWords: (url: string) => request<HeardWord[]>(url.replace(/^\/api/, "")),
  planLesson: (title: string | null) => request<{ id: string }>("/lessons/plan", "POST", { title }),
  renameLesson: (id: string, title: string | null) => request<void>(`/lessons/${id}`, "PATCH", { title }),
  removePlan: (id: string) => request<void>(`/lessons/${id}`, "DELETE"),
  addAgendaItem: (lessonId: string, item: { kind: AgendaKind; text: string; body?: string }) =>
    request<{ id: string }>(`/lessons/${lessonId}/agenda`, "POST", item),
  editAgendaItem: (id: string, patch: { text?: string; body?: string }) =>
    request<void>(`/agenda/${id}`, "PATCH", patch),
  removeAgendaItem: (id: string) => request<void>(`/agenda/${id}`, "DELETE"),
  search: (q: string) => request<SearchHit[]>(`/search?q=${encodeURIComponent(q)}`),

  addNote: (
    lessonId: string,
    note: {
      lineId: string;
      type: AnnotationType;
      note: string;
      correction?: string | null;
      charStart?: number;
      charEnd?: number;
    },
  ) => request<{ id: string }>(`/lessons/${lessonId}/annotations`, "POST", note),
  editNote: (id: string, patch: { type?: AnnotationType; note?: string; correction?: string | null }) =>
    request<void>(`/annotations/${id}`, "PATCH", patch),
  removeNote: (id: string) => request<void>(`/annotations/${id}`, "DELETE"),
  saveModelTake: (id: string, take: Blob, durationMs: number) =>
    request<ModelTake>(`/annotations/${id}/model?durationMs=${Math.round(durationMs)}`, "PUT", take),
  removeModelTake: (id: string) => request<void>(`/annotations/${id}/model`, "DELETE"),

  queue: () => request<ReviewQueue>("/cards/due"),
  grade: (cardId: string, grade: number) => request<unknown>(`/cards/${cardId}/grade`, "POST", { grade }),
  saveRetry: (cardId: string, take: Blob, durationMs: number) =>
    request<RetryView>(`/cards/${cardId}/retries?durationMs=${Math.round(durationMs)}`, "POST", take),
  removeRetry: (id: string) => request<void>(`/retries/${id}`, "DELETE"),
  savePractice: (itemId: string, take: Blob, durationMs: number, part?: number) => {
    const query = new URLSearchParams({ durationMs: String(Math.round(durationMs)) });
    if (part !== undefined) query.set("part", String(part));
    return request<{ id: string }>(`/agenda/${itemId}/takes?${query}`, "POST", take);
  },
  removePractice: (id: string) => request<void>(`/practice/${id}`, "DELETE"),

  questions: () => request<Question[]>("/questions"),
  addQuestion: (input: QuestionInput) => request<{ id: string }>("/questions", "POST", input),
  editQuestion: (id: string, input: Partial<QuestionInput>) =>
    request<void>(`/questions/${id}`, "PATCH", input),
  removeQuestion: (id: string) => request<void>(`/questions/${id}`, "DELETE"),

  addSegment: (lessonId: string, segment: { questionId: string; startLineId: string; endLineId: string }) =>
    request<{ id: string }>(`/lessons/${lessonId}/segments`, "POST", segment),
  editSegment: (id: string, patch: { questionId: string }) =>
    request<void>(`/segments/${id}`, "PATCH", patch),
  removeSegment: (id: string) => request<void>(`/segments/${id}`, "DELETE"),
  saveRubric: (id: string, rubric: Partial<Record<keyof Rubric, RubricEntry>>) =>
    request<void>(`/segments/${id}/rubric`, "PUT", rubric),
  removeRubric: (id: string) => request<void>(`/segments/${id}/rubric`, "DELETE"),

  startRun: (lessonId: string) => request<unknown>(`/lessons/${lessonId}/runs`, "POST"),
  cancelRun: (id: string) => request<{ status: string }>(`/runs/${id}/cancel`, "POST"),
  confirmSuggestion: (id: string, edit: { note?: string; type?: AnnotationType }) =>
    request<unknown>(`/suggestions/${id}/confirm`, "POST", edit),
  dismissSuggestion: (id: string) => request<void>(`/suggestions/${id}/dismiss`, "POST"),

  trends: () => request<Trends>("/trends"),
};

/** Turns a thrown value into a sentence for the screen. */
export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "Something went wrong";
}
