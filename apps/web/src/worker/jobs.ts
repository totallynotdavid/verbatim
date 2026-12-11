import { connect } from "./db/client";
import { scorePractice } from "./practice";
import { Unavailable } from "./pronounce";
import { scoreRetry } from "./retries";
import { cancelPrediction, expireRun, submitRun } from "./scoring";

/** Work the Worker queues for itself on verbatim-jobs. */
export type Job =
  | { kind: "submit-run"; runId: string; origin: string }
  | { kind: "expire-run"; runId: string }
  | { kind: "cancel-prediction"; predictionId: string }
  | { kind: "score-retry"; retryId: string }
  | { kind: "score-practice"; takeId: string };

/** Matches max_retries in wrangler.jsonc. */
const MAX_ATTEMPTS = 10;
/** OpenPronounce on Modal needs about this long to start a cold container. */
const UNAVAILABLE_RETRY_SECONDS = 30;

async function run(env: Env, job: Job, attempts: number): Promise<void> {
  const db = connect(env);
  switch (job.kind) {
    case "submit-run":
      return submitRun(env, db, job.runId, job.origin);
    case "expire-run":
      return expireRun(env, db, job.runId);
    case "cancel-prediction":
      return cancelPrediction(env, job.predictionId);
    case "score-retry":
      return scoreRetry(env, db, job.retryId, attempts >= MAX_ATTEMPTS);
    case "score-practice":
      return scorePractice(env, db, job.takeId, attempts >= MAX_ATTEMPTS);
  }
}

/**
 * Runs each job on its own. An unavailable scorer retries after a pause; any
 * other throw retries at once, until the queue's attempts run out.
 */
export async function handleJobs(batch: MessageBatch<Job>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    try {
      await run(env, message.body, message.attempts);
      message.ack();
    } catch (cause) {
      if (cause instanceof Unavailable) {
        message.retry({ delaySeconds: UNAVAILABLE_RETRY_SECONDS });
      } else {
        console.error(`job ${message.body.kind} failed`, cause);
        message.retry();
      }
    }
  }
}
