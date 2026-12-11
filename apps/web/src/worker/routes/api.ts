import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  AGENDA_KINDS,
  ANNOTATION_TYPES,
  DIFFICULTIES,
  MAX_LINES_PER_APPEND,
  ROLES,
  RUBRIC_DIMENSIONS,
  RUBRIC_RATINGS,
  TOPICS,
} from "@verbatim/contract";
import {
  checkModelTake,
  createAnnotation,
  MAX_MODEL_BYTES,
  removeAnnotation,
  removeModelTake,
  saveModelTake,
  serveModelTake,
  updateAnnotation,
} from "../annotations";
import { issueToken, listTokens, revokeToken } from "../api-tokens";
import { gradeCard, reviewQueue } from "../cards";
import { connect } from "../db/client";
import {
  createQuestion,
  createSegment,
  listQuestions,
  removeQuestion,
  removeRubric,
  removeSegment,
  saveRubric,
  updateQuestion,
  updateSegment,
} from "../interview";
import {
  appendLines,
  attachAudio,
  finishCapture,
  finishWithoutAudio,
  listLessons,
  MAX_LESSON_BYTES,
  planLesson,
  removePlannedLesson,
  renameLesson,
  serveLessonAudio,
  startLesson,
} from "../lessons";
import { addAgendaItem, removeAgendaItem, updateAgendaItem } from "../agenda";
import { searchLessons } from "../search";
import { confirmDeletion, deleteAccount, exportAccount } from "../account";
import {
  acceptInvite,
  createInvite,
  leavePartner,
  previewInvite,
  setRecordingConsent,
  setRole,
  viewer,
} from "../pairing";
import { checkPractice, MAX_PRACTICE_BYTES, removePractice, savePractice, servePractice } from "../practice";
import { checkRetry, MAX_RETRY_BYTES, removeRetry, saveRetry, serveRetry } from "../retries";
import { getReview } from "../review";
import type { Grade } from "../scheduling";
import { cancelRun, confirmSuggestion, dismissSuggestion, serveRunWords, startRun } from "../scoring";
import { endSession, requireSession, requireUser, type AppEnv } from "../session";
import { renameUser } from "../users";
import { declaredSize } from "../storage";
import { getTrends } from "../trends";

/** A refused body or query answers 400 with the first problem, in the shape every other refusal uses. */
const refuse = (result: { success: boolean; error?: { issues: { message: string }[] } }, c: Context) => {
  if (!result.success) return c.json({ error: result.error?.issues[0]?.message ?? "invalid request" }, 400);
};
const body = <T extends z.ZodType>(schema: T) => zValidator("json", schema, refuse);
const query = <T extends z.ZodType>(schema: T) => zValidator("query", schema, refuse);

const id = z.string().min(1).max(64);
const annotationType = z.enum(ANNOTATION_TYPES);
const rubricEntry = z.object({
  rating: z.enum(RUBRIC_RATINGS).optional(),
  note: z.string().max(2000).optional(),
});

const schemas = {
  role: z.object({ role: z.enum(ROLES) }),
  profile: z.object({ name: z.string() }),
  deletion: z.object({ confirm: z.string() }),
  consent: z.object({ consent: z.enum(["yes", "no"]) }),
  invite: z.object({ code: z.string().min(1).max(32) }),
  token: z.object({ name: z.string().trim().min(1).max(80) }),
  audio: z.object({
    durationMs: z.coerce.number().int().nonnegative(),
    offsetMs: z.coerce.number().int().default(0),
  }),
  lines: z.object({
    lines: z
      .array(
        z.object({
          order: z.number().int().nonnegative(),
          text: z.string().min(1).max(5000),
          startMs: z.number().int().nonnegative(),
          endMs: z.number().int().nonnegative(),
          speakerLabel: z.string().max(200).optional(),
        }),
      )
      .max(MAX_LINES_PER_APPEND, `Send at most ${MAX_LINES_PER_APPEND} lines at a time`),
  }),
  annotation: z.object({
    lineId: id,
    type: annotationType,
    note: z.string(),
    correction: z.string().nullable().optional(),
    charStart: z.number().int().nullable().optional(),
    charEnd: z.number().int().nullable().optional(),
  }),
  annotationPatch: z.object({
    type: annotationType.optional(),
    note: z.string().optional(),
    correction: z.string().nullable().optional(),
  }),
  plan: z.object({ title: z.string().nullable().optional() }),
  lessonPatch: z.object({ title: z.string().nullable() }),
  agendaItem: z.object({
    kind: z.enum(AGENDA_KINDS),
    text: z.string(),
    body: z.string().nullable().optional(),
  }),
  agendaPatch: z.object({ text: z.string().optional(), body: z.string().nullable().optional() }),
  search: z.object({ q: z.string() }),
  grade: z.object({ grade: z.number().int().min(0).max(5) }),
  retry: z.object({ durationMs: z.coerce.number().positive() }),
  take: z.object({ durationMs: z.coerce.number().positive() }),
  practice: z.object({
    durationMs: z.coerce.number().positive(),
    part: z.coerce.number().int().min(0).optional(),
  }),
  question: z.object({
    topic: z.enum(TOPICS),
    difficulty: z.enum(DIFFICULTIES),
    prompt: z.string(),
    tags: z.array(z.string()).optional(),
  }),
  questionPatch: z.object({
    topic: z.enum(TOPICS).optional(),
    difficulty: z.enum(DIFFICULTIES).optional(),
    prompt: z.string().optional(),
    tags: z.array(z.string()).optional(),
  }),
  segment: z.object({ questionId: id, startLineId: id, endLineId: id }),
  segmentPatch: z.object({ questionId: id.optional(), startLineId: id.optional(), endLineId: id.optional() }),
  rubric: z.object(
    Object.fromEntries(RUBRIC_DIMENSIONS.map((dimension) => [dimension, rubricEntry.optional()])),
  ),
  confirm: z.object({ note: z.string().optional(), type: annotationType.optional() }),
};

export const api = new Hono<AppEnv>();

// Token management needs the cookie, so a leaked extension token cannot mint more.
api.get("/tokens", requireSession, async (c) => c.json(await listTokens(connect(c.env), c.get("user").id)));

api.post("/tokens", requireSession, body(schemas.token), async (c) =>
  c.json(await issueToken(connect(c.env), c.get("user").id, c.req.valid("json").name), 201),
);

api.delete("/tokens/:id", requireSession, async (c) => {
  const revoked = await revokeToken(connect(c.env), c.get("user").id, c.req.param("id"));
  return revoked ? c.body(null, 204) : c.json({ error: "not found" }, 404);
});

// Leaving, exporting and deleting need the cookie too: an extension token is not the person.
api.post("/me/partner/leave", requireSession, async (c) => {
  await leavePartner(connect(c.env), c.env.AUDIO, c.get("user"));
  return c.body(null, 204);
});

api.get("/me/export", requireSession, async (c) => {
  const data = await exportAccount(connect(c.env), c.get("user"));
  const day = new Date(data.exportedAt).toISOString().slice(0, 10);
  c.header("Content-Disposition", `attachment; filename="verbatim-${day}.json"`);
  c.header("Cache-Control", "no-store");
  return c.json(data);
});

api.delete("/me", requireSession, body(schemas.deletion), async (c) => {
  const user = c.get("user");
  confirmDeletion(user, c.req.valid("json").confirm);
  await deleteAccount(connect(c.env), c.env.AUDIO, user);
  endSession(c);
  return c.body(null, 204);
});

api.use(requireUser);

// --- Account and pairing ---------------------------------------------------

api.get("/me", async (c) => c.json(await viewer(connect(c.env), c.get("user"))));

api.patch("/me", body(schemas.profile), async (c) => {
  await renameUser(connect(c.env), c.get("user"), c.req.valid("json").name);
  return c.body(null, 204);
});

api.post("/me/role", body(schemas.role), async (c) => {
  await setRole(connect(c.env), c.get("user"), c.req.valid("json").role);
  return c.body(null, 204);
});

api.post("/me/consent", body(schemas.consent), async (c) => {
  await setRecordingConsent(connect(c.env), c.get("user"), c.req.valid("json").consent);
  return c.body(null, 204);
});

api.post("/invite", async (c) => c.json({ code: await createInvite(connect(c.env), c.get("user")) }));

api.get("/invite/:code", async (c) =>
  c.json(await previewInvite(connect(c.env), c.get("user"), c.req.param("code"))),
);

api.post("/invite/accept", body(schemas.invite), async (c) => {
  await acceptInvite(connect(c.env), c.get("user"), c.req.valid("json").code);
  return c.body(null, 204);
});

// --- Lessons ---------------------------------------------------------------

api.get("/lessons", async (c) => c.json(await listLessons(connect(c.env), c.get("user"))));

api.post("/lessons", async (c) => c.json(await startLesson(connect(c.env), c.get("user")), 201));

api.post("/lessons/plan", body(schemas.plan), async (c) =>
  c.json(await planLesson(connect(c.env), c.get("user"), c.req.valid("json").title ?? null), 201),
);

api.get("/lessons/:id", async (c) =>
  c.json(await getReview(connect(c.env), c.get("user"), c.req.param("id"))),
);

api.patch("/lessons/:id", body(schemas.lessonPatch), async (c) => {
  await renameLesson(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json").title);
  return c.body(null, 204);
});

api.delete("/lessons/:id", async (c) => {
  await removePlannedLesson(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.post("/lessons/:id/agenda", body(schemas.agendaItem), async (c) =>
  c.json(await addAgendaItem(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json")), 201),
);

api.patch("/agenda/:id", body(schemas.agendaPatch), async (c) => {
  await updateAgendaItem(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json"));
  return c.body(null, 204);
});

api.delete("/agenda/:id", async (c) => {
  await removeAgendaItem(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.post("/agenda/:id/takes", query(schemas.practice), async (c) => {
  const size = declaredSize(c.req.raw, MAX_PRACTICE_BYTES, "practice take");
  const { durationMs, part } = c.req.valid("query");
  const db = connect(c.env);
  const target = await checkPractice(db, c.get("user"), c.req.param("id"), durationMs, part);
  return c.json(
    await savePractice(c.env, db, c.get("user"), target, { request: c.req.raw, size, durationMs }),
    201,
  );
});

api.get("/practice/:id/audio", async (c) =>
  servePractice(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"), c.req.raw),
);

api.delete("/practice/:id", async (c) => {
  await removePractice(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.get("/search", query(schemas.search), async (c) =>
  c.json(await searchLessons(connect(c.env), c.get("user"), c.req.valid("query").q)),
);

api.post("/lessons/:id/lines", body(schemas.lines), async (c) =>
  c.json(await appendLines(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json").lines)),
);

api.post("/lessons/:id/finish", async (c) =>
  c.json({ status: await finishCapture(connect(c.env), c.get("user"), c.req.param("id")) }),
);

api.post("/lessons/:id/abandon-audio", async (c) =>
  c.json({ status: await finishWithoutAudio(connect(c.env), c.get("user"), c.req.param("id")) }),
);

api.put("/lessons/:id/audio", query(schemas.audio), async (c) => {
  const size = declaredSize(c.req.raw, MAX_LESSON_BYTES, "recording");
  const { durationMs, offsetMs } = c.req.valid("query");
  const status = await attachAudio(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"), {
    request: c.req.raw,
    size,
    durationMs,
    offsetMs,
  });
  return c.json({ status });
});

api.get("/lessons/:id/audio", async (c) =>
  serveLessonAudio(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"), c.req.raw),
);

// --- Notes, cards and retries ----------------------------------------------

api.post("/lessons/:id/annotations", body(schemas.annotation), async (c) =>
  c.json(await createAnnotation(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json")), 201),
);

api.patch("/annotations/:id", body(schemas.annotationPatch), async (c) => {
  await updateAnnotation(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json"));
  return c.body(null, 204);
});

api.delete("/annotations/:id", async (c) => {
  await removeAnnotation(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.put("/annotations/:id/model", query(schemas.take), async (c) => {
  const size = declaredSize(c.req.raw, MAX_MODEL_BYTES, "model recording");
  const { durationMs } = c.req.valid("query");
  const db = connect(c.env);
  const annotation = await checkModelTake(db, c.get("user"), c.req.param("id"), durationMs);
  return c.json(await saveModelTake(db, c.env.AUDIO, annotation, { request: c.req.raw, size, durationMs }));
});

api.get("/annotations/:id/model", async (c) =>
  serveModelTake(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"), c.req.raw),
);

api.delete("/annotations/:id/model", async (c) => {
  await removeModelTake(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.get("/cards/due", async (c) => c.json(await reviewQueue(connect(c.env), c.get("user"))));

api.post("/cards/:id/grade", body(schemas.grade), async (c) =>
  c.json(
    await gradeCard(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json").grade as Grade),
  ),
);

api.post("/cards/:id/retries", query(schemas.retry), async (c) => {
  const size = declaredSize(c.req.raw, MAX_RETRY_BYTES, "retry");
  const { durationMs } = c.req.valid("query");
  const db = connect(c.env);
  const card = await checkRetry(db, c.get("user"), c.req.param("id"), durationMs);
  return c.json(
    await saveRetry(c.env, db, c.get("user"), card, { request: c.req.raw, size, durationMs }),
    201,
  );
});

api.get("/retries/:id/audio", async (c) =>
  serveRetry(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"), c.req.raw),
);

api.delete("/retries/:id", async (c) => {
  await removeRetry(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

// --- Interview practice ----------------------------------------------------

api.get("/questions", async (c) => c.json(await listQuestions(connect(c.env))));

api.post("/questions", body(schemas.question), async (c) =>
  c.json(await createQuestion(connect(c.env), c.get("user"), c.req.valid("json")), 201),
);

api.patch("/questions/:id", body(schemas.questionPatch), async (c) => {
  await updateQuestion(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json"));
  return c.body(null, 204);
});

api.delete("/questions/:id", async (c) => {
  await removeQuestion(connect(c.env), c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.post("/lessons/:id/segments", body(schemas.segment), async (c) =>
  c.json(await createSegment(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json")), 201),
);

api.patch("/segments/:id", body(schemas.segmentPatch), async (c) => {
  await updateSegment(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json"));
  return c.body(null, 204);
});

api.delete("/segments/:id", async (c) => {
  await removeSegment(connect(c.env), c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.put("/segments/:id/rubric", body(schemas.rubric), async (c) => {
  await saveRubric(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json"));
  return c.body(null, 204);
});

api.delete("/segments/:id/rubric", async (c) => {
  await removeRubric(connect(c.env), c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

// --- Analysis --------------------------------------------------------------

api.post("/lessons/:id/runs", async (c) =>
  c.json(
    await startRun(c.env, connect(c.env), c.get("user"), c.req.param("id"), new URL(c.req.url).origin),
    201,
  ),
);

api.get("/runs/:id/words", (c) =>
  serveRunWords(connect(c.env), c.env.AUDIO, c.get("user"), c.req.param("id"), c.req.raw),
);

api.post("/runs/:id/cancel", async (c) =>
  c.json({ status: await cancelRun(c.env, connect(c.env), c.get("user"), c.req.param("id")) }),
);

api.post("/suggestions/:id/confirm", body(schemas.confirm), async (c) =>
  c.json(await confirmSuggestion(connect(c.env), c.get("user"), c.req.param("id"), c.req.valid("json")), 201),
);

api.post("/suggestions/:id/dismiss", async (c) => {
  await dismissSuggestion(connect(c.env), c.get("user"), c.req.param("id"));
  return c.body(null, 204);
});

api.get("/trends", async (c) => c.json(await getTrends(connect(c.env), c.get("user"))));
