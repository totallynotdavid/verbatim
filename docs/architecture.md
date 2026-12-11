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

## Packages

The repository is a Bun workspace. Each package has its own `package.json`,
scripts and dependencies.

| Package                                     | Name                  | Holds                                                                                    |
| ------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------- |
| [`apps/web`](../apps/web)                   | `@verbatim/web`       | The Worker (`src/worker`), the site (`src/client`), the migrations and the Worker tests. |
| [`apps/extension`](../apps/extension)       | `@verbatim/extension` | The Chrome extension, built with WXT and released on its own version.                    |
| [`packages/contract`](../packages/contract) | `@verbatim/contract`  | Names and shapes the Worker, the site and the extension share.                           |

The Worker and the site are one package because they build and deploy as one
Worker. `@verbatim/contract` ships its TypeScript source, and each app compiles
it in its own build.

## Request path

[`src/worker/index.ts`](../apps/web/src/worker/index.ts) builds one Hono app:

1. `/auth/google`, `/auth/google/callback` and `POST /logout` go to
   [`routes/auth.ts`](../apps/web/src/worker/routes/auth.ts).
2. `/scoring/audio` and `/scoring/whisperx` go to
   [`routes/scoring.ts`](../apps/web/src/worker/routes/scoring.ts), authorized
   by a run-scoped token ([scoring](scoring.md#worker-authorization)).
3. `/api/*` goes to [`routes/api.ts`](../apps/web/src/worker/routes/api.ts). It
   resolves the caller from the session cookie or a bearer token
   ([`session.ts`](../apps/web/src/worker/session.ts)), validates the body with
   zod, and calls one feature module. An unknown `/api` path gets a JSON 404.
4. Everything else is served from `dist/client` through the `ASSETS` binding,
   with the SPA's `index.html` as the fallback.

A feature module throws `Refused`
([`errors.ts`](../apps/web/src/worker/errors.ts)) with a status and a message.
`index.ts` turns it into `{ "error": message }`.

The queue handler, `handleJobs` in [`jobs.ts`](../apps/web/src/worker/jobs.ts),
runs five jobs: `submit-run`, `expire-run`, `cancel-prediction`, `score-retry`
and `score-practice`.

## Worker modules

| File                                                                                                                                              | Owns                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [`google.ts`](../apps/web/src/worker/google.ts), [`session.ts`](../apps/web/src/worker/session.ts), [`users.ts`](../apps/web/src/worker/users.ts) | Google sign-in, the session cookie, finding or creating a user.            |
| [`api-tokens.ts`](../apps/web/src/worker/api-tokens.ts), [`login-limit.ts`](../apps/web/src/worker/login-limit.ts)                                | Bearer tokens for the extension and the lockout after unknown tokens.      |
| [`pairing.ts`](../apps/web/src/worker/pairing.ts)                                                                                                 | Role, invite codes, pairing, leaving a partner, consent.                   |
| [`account.ts`](../apps/web/src/worker/account.ts)                                                                                                 | Exporting and deleting an account.                                         |
| [`access.ts`](../apps/web/src/worker/access.ts)                                                                                                   | Who may read or write a lesson or card.                                    |
| [`lessons.ts`](../apps/web/src/worker/lessons.ts)                                                                                                 | Planning, renaming and starting a lesson, caption lines, the recording.    |
| [`agenda.ts`](../apps/web/src/worker/agenda.ts)                                                                                                   | A lesson's topics and readings.                                            |
| [`search.ts`](../apps/web/src/worker/search.ts)                                                                                                   | Searching titles, agendas, lines and notes across the viewer's lessons.    |
| [`review.ts`](../apps/web/src/worker/review.ts)                                                                                                   | The lesson list and one lesson's transcript, notes, segments and analysis. |
| [`annotations.ts`](../apps/web/src/worker/annotations.ts)                                                                                         | Note writes and their review cards.                                        |
| [`cards.ts`](../apps/web/src/worker/cards.ts), [`scheduling.ts`](../apps/web/src/worker/scheduling.ts)                                            | The study queue and SM-2.                                                  |
| [`retries.ts`](../apps/web/src/worker/retries.ts)                                                                                                 | Retry takes and their OpenPronounce score.                                 |
| [`practice.ts`](../apps/web/src/worker/practice.ts)                                                                                               | Practice takes on agenda items and their score.                            |
| [`pronounce.ts`](../apps/web/src/worker/pronounce.ts)                                                                                             | The OpenPronounce request both kinds of take use.                          |
| [`interview.ts`](../apps/web/src/worker/interview.ts)                                                                                             | The question bank, answer segments and rubrics.                            |
| [`scoring.ts`](../apps/web/src/worker/scoring.ts)                                                                                                 | Lesson analysis runs, flagging words, suggestions.                         |
| [`trends.ts`](../apps/web/src/worker/trends.ts)                                                                                                   | Aggregates across the viewer's lessons.                                    |
| [`storage.ts`](../apps/web/src/worker/storage.ts)                                                                                                 | Serving an R2 object with ETag and range support.                          |
| [`db/schema.ts`](../apps/web/src/worker/db/schema.ts), [`db/client.ts`](../apps/web/src/worker/db/client.ts)                                      | The drizzle schema and the D1 client.                                      |
| [`packages/contract`](../packages/contract/src/index.ts)                                                                                          | Names and shapes the Worker, the site and the extension share.             |

## Data model

All tables are in [`db/schema.ts`](../apps/web/src/worker/db/schema.ts).
Migrations in `apps/web/drizzle/` are generated from it.

```text
users ─┬─ partner_id ─▶ users
       ├─▶ api_tokens
       └─ tutor_id / student_id ─▶ lessons ─┬─▶ agenda_items ─▶ practice_takes
                                            ├─▶ lines
                                            ├─▶ annotations ─▶ cards ─▶ retries ─▶ retry_scores
                                            ├─▶ segments ─▶ questions
                                            └─▶ runs ─▶ suggestions
```

| Table            | Holds                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`          | Google email, an editable name, the Google `picture` address, `role`, `partner_id`, `recording_consent`, a one-time `invite_code`, `session_version`, and `deleted_at` on a deleted account's stand-in. |
| `login_attempts` | Failed bearer tokens per address and any lockout.                                                                                                                                                       |
| `api_tokens`     | An extension token: its name, SHA-256 and last use.                                                                                                                                                     |
| `lessons`        | One lesson: tutor, student, an optional `title`, times, `status` (`planned` before it records), the recording (`audio_key`, duration, offset) and both consent values as they were at the start.        |
| `agenda_items`   | A topic or reading on a lesson: `kind`, the topic or reading title, the passage, and `author_id`.                                                                                                       |
| `practice_takes` | A take on an agenda item: its R2 key, duration, `recorded_by`, the reading part it reads, and its OpenPronounce result.                                                                                 |
| `lines`          | One caption line: text, `start_ms`, `end_ms`, `ord`, and the speaker. Text and `ord` never change.                                                                                                      |
| `annotations`    | A note on a line: `type`, an optional character range, the text, an optional `correction`, `author_id`, `source` (`tutor` or `auto`), and the author's model recording (`model_audio_key`, duration).   |
| `cards`          | SM-2 state for one note, in the student's queue.                                                                                                                                                        |
| `retries`        | A student's take at a flagged phrase: its R2 key and duration.                                                                                                                                          |
| `retry_scores`   | OpenPronounce's result for one take.                                                                                                                                                                    |
| `questions`      | The question bank: topic, difficulty, prompt, tags.                                                                                                                                                     |
| `segments`       | Transcript lines where the student answered one question, with the tutor's rubric.                                                                                                                      |
| `runs`           | One WhisperX analysis of a lesson: status, prediction id, counts, error, `words_key`.                                                                                                                   |
| `suggestions`    | A flagged word waiting for the tutor: note, range, confidence, `status`, and once confirmed the `annotation_id`.                                                                                        |

Rows hold R2 keys, never URLs. Audio is read only through the routes in
[auth](auth.md#recording-audio) and [scoring](scoring.md#worker-authorization).
