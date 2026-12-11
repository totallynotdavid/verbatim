import { Hono } from "hono";
import { connect } from "../db/client";
import {
  acceptPrediction,
  authorizeRun,
  SCORING_AUDIO_PATH,
  SCORING_CALLBACK_PATH,
  serveRunAudio,
} from "../scoring";
import type { AppEnv } from "../session";

/** The two URLs Replicate calls for a run. Each carries a run-scoped signed token instead of a session. */
export const scoring = new Hono<AppEnv>();

scoring.get(SCORING_AUDIO_PATH, async (c) => {
  const runId = await authorizeRun(c.env, new URL(c.req.url), "audio");
  if (runId instanceof Response) return runId;
  return serveRunAudio(c.env, connect(c.env), runId, c.req.raw);
});

scoring.post(SCORING_CALLBACK_PATH, async (c) => {
  const runId = await authorizeRun(c.env, new URL(c.req.url), "callback");
  if (runId instanceof Response) return runId;
  return acceptPrediction(connect(c.env), c.env.AUDIO, runId, c.req.raw);
});
