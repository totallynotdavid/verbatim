import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { Refused } from "./errors";
import { handleJobs, type Job } from "./jobs";
import { api } from "./routes/api";
import { auth } from "./routes/auth";
import { scoring } from "./routes/scoring";
import type { AppEnv } from "./session";

const app = new Hono<AppEnv>();

app.onError((error, c) => {
  if (error instanceof Refused) return c.json({ error: error.message }, error.status);
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  console.error(error);
  return c.json({ error: "internal error" }, 500);
});

app.route("/", auth);
app.route("/", scoring);
app.route("/api", api);
app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

// The SPA is public: it asks `/api/me` and shows sign-in on a 401.
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default { fetch: app.fetch, queue: handleJobs } satisfies ExportedHandler<Env, Job>;
