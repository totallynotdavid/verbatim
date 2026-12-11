# Sign-in, pairing and access

## Sign-in

```text
GET  /auth/google            redirect to Google
GET  /auth/google/callback   back from Google, starts a session
POST /logout                 ends every session of the user
GET  /api/me                 the signed-in user, or 401
```

Google is the only provider
([`routes/auth.ts`](../apps/web/src/worker/routes/auth.ts),
[`google.ts`](../apps/web/src/worker/google.ts)). `/auth/google` stores the
OAuth state and PKCE verifier in a 10-minute `verbatim_google` cookie and
redirects to Google. The callback checks the state, exchanges the code, and
accepts the ID token only when its audience, issuer and expiry are valid and the
email is verified. The first sign-in creates the user with the Google name; the
email is stored lowercased. Every sign-in stores the Google photo's address
(https only), and none overwrites the name, which the user can change. A failed
sign-in lands on `/?login=failed`.

The session is the `verbatim_session` cookie: `httpOnly`, `Secure`,
`SameSite=Lax`, 30 days. Its value is the user id, a session version and the
expiry, signed with HMAC-SHA256 under `SESSION_SECRET`
([`session.ts`](../apps/web/src/worker/session.ts)). A cookie whose signature,
expiry or version does not match is refused with 401.

Signing out bumps the user's session version, so every cookie the user holds, in
every browser, stops working. Rotating `SESSION_SECRET` signs out everyone.

The OAuth client and the secrets are set up in [deploy.md](deploy.md).

## Roles and pairing

| Route                     | Body          | Result                                 |
| ------------------------- | ------------- | -------------------------------------- |
| `POST /api/me/role`       | `{ role }`    | Sets `tutor` or `student`, once.       |
| `POST /api/invite`        | none          | `{ code }`, the user's invite code.    |
| `GET /api/invite/:code`   | none          | `{ inviter, role }`, before accepting. |
| `POST /api/invite/accept` | `{ code }`    | Pairs the user with the code's owner.  |
| `POST /api/me/consent`    | `{ consent }` | Sets the user's answer, `yes` or `no`. |

[`pairing.ts`](../apps/web/src/worker/pairing.ts) holds the rules:

- A second role change is refused with 409.
- An invite code is six characters from an alphabet without look-alikes (no `I`,
  `O`, `0` or `1`). Asking again returns the same code, and two first requests
  at once both get the stored one. Entering a code ignores case and surrounding
  spaces. Pairing clears the code.
- A pair is exactly one tutor and one student. Redeeming your own code, a used
  code, or a code of the same role is refused. A user without a role takes the
  role opposite the code's owner; the preview's `role` says which.

The site shares an invite as `/join/CODE`. The client keeps the code in
`sessionStorage` across the Google sign-in, which always returns to `/`, and
offers to accept it on the next screen
([`invite.ts`](../apps/web/src/client/lib/invite.ts)).

## Profile, partner and account

| Route                        | Body          | Result                                         |
| ---------------------------- | ------------- | ---------------------------------------------- |
| `PATCH /api/me`              | `{ name }`    | 204. Renames the user.                         |
| `POST /api/me/partner/leave` | none          | 204. Ends the pairing for both people.         |
| `GET /api/me/export`         | none          | The user's data as a JSON attachment.          |
| `DELETE /api/me`             | `{ confirm }` | 204. Deletes the account and ends the session. |

A name is trimmed, cannot be empty and holds at most 80 characters
([`users.ts`](../apps/web/src/worker/users.ts)). Captions are matched to people
by name, so the name should be the one Google Meet shows.

Leaving ([`pairing.ts`](../apps/web/src/worker/pairing.ts)) clears `partner_id`
and `recording_consent` on both users and keeps both roles. The pair's planned
lessons are deleted with their practice takes. Recorded lessons stay readable to
both and become read-only (see `liveLesson` below). Either person can pair again
through a new invite.

The export ([`account.ts`](../apps/web/src/worker/account.ts)) holds the
account, every lesson the user is a member of with its agenda, lines and notes,
the user's cards, and the user's practice and retry takes with their scores. It
holds no audio.

Deleting needs `confirm` equal to the user's email, ignoring case and
surrounding spaces; anything else gets 400. Deletion leaves the partner first,
then deletes the user's cards, retries, practice takes, model recordings and API
tokens, with their R2 objects. The `users` row stays as a stand-in: its name
becomes "Former tutor" or "Former student", its email
`deleted-<id>@deleted.invalid`, its photo and invite code are cleared,
`deleted_at` is set and the session version is bumped. Lessons stay with the
partner and show the stand-in name. A lesson whose other member was already
deleted is deleted whole, with its recordings. The same Google account can sign
up again as a new user.

Leaving, exporting and deleting need the cookie, like managing tokens.

## Setup pages

A signed-in user without a partner and without lessons sees only the setup
pages, one question or task each, each at its own address so Back works
([`setup/`](../apps/web/src/client/pages/setup)):

| Page                | Asks or does                                      |
| ------------------- | ------------------------------------------------- |
| `/setup`            | Whether the user has an invite code.              |
| `/setup/code`       | The code, then pairs.                             |
| `/setup/role`       | Tutor or student, for the user who invites.       |
| `/setup/invite`     | The invite link and code; moves on once paired.   |
| `/setup/recording`  | Yes or no to recording, after pairing.            |
| `/setup/extension`  | Install steps; connects the extension. Skippable. |
| `/setup/microphone` | Asks the extension for the microphone. Skippable. |

An address the user is already past resolves to the next page: a user with a
role asking for `/setup` lands on `/setup/invite`, and a paired user asking for
a pairing page lands on `/setup/recording`. A pending `/join/CODE` shows the
accept page instead of these. After setup, the home page shows the one step
still missing before a first recorded lesson. A user who left a partner keeps
the home page and its past lessons; it offers `/setup` to find a new one.

## Consent

Each user answers once whether the pair's lessons may be recorded.
`POST /api/me/consent` stores `"yes"` or `"no"` in `recording_consent`, which is
null until the user answers. `GET /api/me` returns the user's answer and the
partner's, so each sees whether the other said no or has not answered yet.

`POST /api/lessons` ([`lessons.ts`](../apps/web/src/worker/lessons.ts)) reads
both answers at call time and refuses to create a lesson unless both are
`"yes"`. A "no" from either user stops recording for the pair until that user
changes it in Settings. The lesson stores `consent_tutor` and `consent_student`,
so a later answer does not alter an existing lesson.

## Who can read and write what

Every route that touches a lesson checks the user against it with a helper from
[`access.ts`](../apps/web/src/worker/access.ts).

| Helper         | Rule                                                      | Refusal                     |
| -------------- | --------------------------------------------------------- | --------------------------- |
| `isMember`     | The user is the lesson's `tutorId` or `studentId`.        | none                        |
| `ownLesson`    | The lesson exists and the user is a member.               | 404 unknown, 403 not member |
| `liveLesson`   | `ownLesson`, and the other member is the user's partner.  | 403                         |
| `tutorLesson`  | `liveLesson`, and the user is the lesson's tutor.         | 403                         |
| `requireTutor` | The user's role is `tutor`, for content outside a lesson. | 403                         |
| `ownCard`      | The review card exists and its lesson passes `ownLesson`. | 404 unknown card            |

A lesson from a past partnership is read-only: titles, agendas, notes, interview
segments and analysis go through `liveLesson` or `tutorLesson`. The student's
own study still goes through `ownLesson`: grading cards, retries and practice
takes. Capture does too, so a pairing that ends during a call keeps its
recording.

Both members can read everything in a lesson. Both can write notes, and a note
can be edited or deleted only by its author. Only the lesson's tutor can tag
interview segments, write rubrics, or run and review the lesson analysis. A
retry take or a practice take can be deleted only by whoever recorded it, and a
note's model recording can be saved or deleted only by the note's author.

The question bank is outside any lesson. `GET /api/questions` needs only a
signed-in user, so a student reads the whole bank. Writing a question calls
`requireTutor`.

The web UI hides controls the API would refuse. The API check is the rule.

## Recording audio

Recordings live in the R2 bucket bound as `AUDIO` and have no public URL. Four
routes stream them after the membership check:

```text
GET /api/lessons/<lessonId>/audio
GET /api/retries/<retryId>/audio
GET /api/annotations/<annotationId>/model
GET /api/practice/<takeId>/audio
```

All go through `serveObject` in
[`storage.ts`](../apps/web/src/worker/storage.ts), which answers `Range`
requests with 206, sends an `ETag`, and answers a matching conditional request
with 304. A retry is checked through its review card, a model recording through
its note's lesson, and a practice take through its agenda item's lesson.

| Status | Cause                                       |
| ------ | ------------------------------------------- |
| 401    | Not signed in.                              |
| 403    | Signed in, but not a member of the lesson.  |
| 404    | Unknown id, or the lesson has no recording. |

A lesson recording is sent with `Cache-Control: private, no-cache`, because a
new upload replaces it under the same URL. A retry take never changes and is
sent with `private, max-age=3600`. A model recording's URL carries its take id,
which changes when it is re-recorded, so it is sent with
`private, max-age=86400, immutable`. A practice take never changes and is sent
with the same header.

The words an analysis heard ([scoring.md](scoring.md#heard-words)) are served
the same way, to either member of the run's lesson:

```text
GET /api/runs/<runId>/words
```

A run's words never change, so they are sent with
`private, max-age=86400, immutable`. They get 404 when the run has no words,
including after a new recording replaced the one they were heard in.

## API tokens

The extension and scripts call the API with a bearer token instead of the cookie
([`api-tokens.ts`](../apps/web/src/worker/api-tokens.ts)).

```text
POST   /api/tokens        { name }   201, the token row and its secret
GET    /api/tokens                   the user's tokens, without secrets
DELETE /api/tokens/:id               204, or 404
Authorization: Bearer verbatim_...
```

Managing tokens needs the cookie; a token cannot mint another token. The secret
is shown once, and only its SHA-256 is stored. Each use stamps `last_used_at`.

Every other `/api/*` route accepts either the cookie or a token. A malformed
`Authorization` header gets 401. After five unknown tokens from one address
within 15 minutes ([`login-limit.ts`](../apps/web/src/worker/login-limit.ts)),
that address gets 429 with `Retry-After` until the window ends. A valid token
still works from a locked address.

## Replicate's routes

`/scoring/audio` and `/scoring/whisperx` are called by Replicate, not by a
signed-in user. Their authorization is in
[scoring.md](scoring.md#worker-authorization).
