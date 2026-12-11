# Architecture

Verbatim is one Cloudflare Worker. It serves the site's static files and a JSON
API, keeps data in D1, keeps audio in R2, and runs slow work from a Queue. A
Chrome extension captures a Google Meet lesson and sends it to the same API.

```text
 Chrome extension ──bearer token──▶ ┌──────────────────────┐ ◀──cookie── Site (SPA)
 (captions, mixed audio)            │ Worker               │
                                    │  /api/*   Hono API   │ ──▶ D1  (rows)
                                    │  /auth/*  Google     │ ──▶ R2  (audio)
                                    │  /scoring/*          │ ──▶ Queue verbatim-jobs ─┐
                                    └──────────────────────┘ ◀── queue handler ◀──────┘
                                       │            ▲                   │
                     POST prediction   │            │ GET /scoring/audio│ POST /pronunciation
                                       ▼            │ POST /scoring/... ▼
                                  Replicate (WhisperX)               OpenPronounce (Modal)
```

## Request path

[`src/worker/index.ts`](../src/worker/index.ts) builds one Hono app:

1. `/auth/google`, `/auth/google/callback` and `POST /logout` go to
   [`routes/auth.ts`](../src/worker/routes/auth.ts).
2. `/scoring/audio` and `/scoring/whisperx` go to
   [`routes/scoring.ts`](../src/worker/routes/scoring.ts), authorized by a
   run-scoped token ([scoring](scoring.md#worker-authorization)).
3. `/api/*` goes to [`routes/api.ts`](../src/worker/routes/api.ts). It resolves
   the caller from the session cookie or a bearer token
   ([`session.ts`](../src/worker/session.ts)), validates the body with zod, and
   calls one feature module. An unknown `/api` path gets a JSON 404.
4. Everything else is served from `dist/client` through the `ASSETS` binding,
   with the SPA's `index.html` as the fallback.

A feature module throws `Refused` ([`errors.ts`](../src/worker/errors.ts)) with
a status and a message. `index.ts` turns it into `{ "error": message }`.

The queue handler, `handleJobs` in [`jobs.ts`](../src/worker/jobs.ts), runs four
jobs: `submit-run`, `expire-run`, `cancel-prediction` and `score-retry`.

## Worker modules

| File                                                                                                                   | Owns                                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [`google.ts`](../src/worker/google.ts), [`session.ts`](../src/worker/session.ts), [`users.ts`](../src/worker/users.ts) | Google sign-in, the session cookie, finding or creating a user.            |
| [`api-tokens.ts`](../src/worker/api-tokens.ts), [`login-limit.ts`](../src/worker/login-limit.ts)                       | Bearer tokens for the extension and the lockout after unknown tokens.      |
| [`pairing.ts`](../src/worker/pairing.ts)                                                                               | Role, invite codes, pairing, consent.                                      |
| [`access.ts`](../src/worker/access.ts)                                                                                 | Who may read or write a lesson or card.                                    |
| [`lessons.ts`](../src/worker/lessons.ts)                                                                               | Starting a lesson, appending caption lines, the recording.                 |
| [`review.ts`](../src/worker/review.ts)                                                                                 | The lesson list and one lesson's transcript, notes, segments and analysis. |
| [`annotations.ts`](../src/worker/annotations.ts)                                                                       | Note writes and their review cards.                                        |
| [`cards.ts`](../src/worker/cards.ts), [`scheduling.ts`](../src/worker/scheduling.ts)                                   | The study queue and SM-2.                                                  |
| [`retries.ts`](../src/worker/retries.ts)                                                                               | Retry takes and their OpenPronounce score.                                 |
| [`interview.ts`](../src/worker/interview.ts)                                                                           | The question bank, answer segments and rubrics.                            |
| [`scoring.ts`](../src/worker/scoring.ts)                                                                               | Lesson analysis runs, flagging words, suggestions.                         |
| [`trends.ts`](../src/worker/trends.ts)                                                                                 | Aggregates across the viewer's lessons.                                    |
| [`storage.ts`](../src/worker/storage.ts)                                                                               | Serving an R2 object with ETag and range support.                          |
| [`db/schema.ts`](../src/worker/db/schema.ts), [`db/client.ts`](../src/worker/db/client.ts)                             | The drizzle schema and the D1 client.                                      |
| [`src/shared/model.ts`](../src/shared/model.ts)                                                                        | Names and shapes the Worker, the site and the extension share.             |

## Data model

All tables are in [`db/schema.ts`](../src/worker/db/schema.ts). Migrations in
`drizzle/` are generated from it.

```text
users ─┬─ partner_id ─▶ users
       ├─▶ api_tokens
       └─ tutor_id / student_id ─▶ lessons ─┬─▶ lines
                                            ├─▶ annotations ─▶ cards ─▶ retries ─▶ retry_scores
                                            ├─▶ segments ─▶ questions
                                            └─▶ runs ─▶ suggestions
```

| Table            | Holds                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`          | Google email and name, `role`, `partner_id`, `standing_consent`, a one-time `invite_code`, and `session_version`.                             |
| `login_attempts` | Failed bearer tokens per address and any lockout.                                                                                             |
| `api_tokens`     | An extension token: its name, SHA-256 and last use.                                                                                           |
| `lessons`        | One lesson: tutor, student, times, `status`, the recording (`audio_key`, duration, offset) and both consent values as they were at the start. |
| `lines`          | One caption line: text, `start_ms`, `end_ms`, `ord`, and the speaker. Text and `ord` never change.                                            |
| `annotations`    | A note on a line: `type`, an optional character range, `author_id`, and `source` (`tutor` or `auto`).                                         |
| `cards`          | SM-2 state for one note, in the student's queue.                                                                                              |
| `retries`        | A student's take at a flagged phrase: its R2 key and duration.                                                                                |
| `retry_scores`   | OpenPronounce's result for one take.                                                                                                          |
| `questions`      | The question bank: topic, difficulty, prompt, tags.                                                                                           |
| `segments`       | Transcript lines where the student answered one question, with the tutor's rubric.                                                            |
| `runs`           | One WhisperX analysis of a lesson: status, prediction id, counts, error.                                                                      |
| `suggestions`    | A flagged word waiting for the tutor: note, range, confidence, `status`, and once confirmed the `annotation_id`.                              |

Rows hold R2 keys, never URLs. Audio is read only through the routes in
[auth](auth.md#recording-audio) and [scoring](scoring.md#worker-authorization).
