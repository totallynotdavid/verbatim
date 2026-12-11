# Pronunciation scoring

Two optional services add pronunciation feedback. Without them the rest of
Verbatim works unchanged.

| Service                                                     | Input                      | Output                                |
| ----------------------------------------------------------- | -------------------------- | ------------------------------------- |
| WhisperX on [Replicate](https://replicate.com)              | A whole lesson recording   | Draft notes for the tutor to confirm. |
| [OpenPronounce](https://github.com/Halleck45/OpenPronounce) | One retry or practice take | A read-only score on the take.        |

## Setup

Set each value as a Worker secret, from `apps/web`. Locally, put them in
`apps/web/.dev.vars` instead ([development](development.md)).

**Replicate.** Create an API token on a Replicate account with billing, then:

```sh
bunx wrangler secret put REPLICATE_API_TOKEN
```

**Callback secret.** Replicate's requests to the Worker are authorized with
tokens derived from a secret you generate:

```sh
openssl rand -hex 32 | bunx wrangler secret put SCORING_CALLBACK_SECRET
```

**OpenPronounce.** Deploy it with
[`infra/openpronounce`](../infra/openpronounce/README.md), then:

```sh
bunx wrangler secret put OPENPRONOUNCE_URL     # https://<workspace>--verbatim-openpronounce.modal.run
bunx wrangler secret put OPENPRONOUNCE_KEY     # Modal proxy token id
bunx wrangler secret put OPENPRONOUNCE_SECRET  # Modal proxy token secret
```

| Variable                                    | Needed by       | When unset                                                                           |
| ------------------------------------------- | --------------- | ------------------------------------------------------------------------------------ |
| `REPLICATE_API_TOKEN`                       | Lesson analysis | The run fails at once with "REPLICATE_API_TOKEN is not set on this deployment".      |
| `SCORING_CALLBACK_SECRET`                   | Lesson analysis | The run fails at once with a message naming it. Both `/scoring/*` routes answer 503. |
| `OPENPRONOUNCE_URL`                         | Retry scoring   | Takes are not scored and nothing errors.                                             |
| `OPENPRONOUNCE_KEY`, `OPENPRONOUNCE_SECRET` | Retry scoring   | The request goes without `Modal-Key` and `Modal-Secret` headers.                     |

## Lesson analysis

The lesson's tutor starts a run on a `ready` lesson that has a recording. It is
never automatic, because Replicate bills each run. One run per lesson can be
active at a time.

```http
POST /api/lessons/:id/runs    → 201, the run
POST /api/runs/:id/cancel     → { status }
```

```text
POST /api/lessons/:id/runs ──▶ queue: submit-run ──▶ Replicate
                                                      │ fetches  GET /scoring/audio
                                                      ▼
  suggestions, words.json ◀── saveResults ◀── POST /scoring/whisperx
```

1. `startRun` inserts a `runs` row (`queued`) and sends two jobs to the queue:
   `submit-run`, and `expire-run` delayed by 30 minutes. A lesson that is not
   `ready` or has no recording gets 400, and a lesson with an active run
   gets 409.
2. `submitRun` moves the run to `transcribing` and creates a Replicate
   prediction on the model version pinned as `WHISPERX_VERSION` in
   [`scoring.ts`](../apps/web/src/worker/scoring.ts). The input is `audio_file`
   (a run-scoped URL to `/scoring/audio`), `language: "en"`,
   `align_output: true` and `diarization: false`, with the callback as webhook
   for the `completed` event. It sends `Cancel-After: 15m`.
3. Replicate fetches the audio, then posts the prediction to
   `/scoring/whisperx`. The first delivery moves the run to `scoring`.
4. `flagWords` turns the aligned words into drafts and `saveResults` writes
   them, with every heard word to R2 ([Heard words](#heard-words)). The run ends
   `complete` with `wordsRead` and `suggestionsCreated`. The rest of the raw
   output is not stored.

A prediction that did not succeed, or returned no aligned segments, fails the
run with a message that says which. A run that has not reported back within 30
minutes fails with "The analysis did not report back within 30 minutes".
Canceling fails the run with "Canceled" and sends a `cancel-prediction` job to
stop Replicate.

`GET /api/lessons/:id` gives the tutor the latest run, the pending drafts
(lowest confidence first), and counts of confirmed and dismissed ones
([`review.ts`](../apps/web/src/worker/review.ts)). The student gets no run or
drafts.

### Which words become drafts

`flagWords` in [`scoring.ts`](../apps/web/src/worker/scoring.ts) keeps a word
when:

- it has both a `start` time and an alignment `score`, and the score is below
  `LOW_CONFIDENCE` (0.35);
- it is at least `MIN_WORD_LENGTH` (2) characters after stripping punctuation;
- its time, `start × 1000 + audioOffsetMs`, falls within 1.5 seconds of a
  caption line, and that line was spoken by the student.

Words are ranked lowest score first, and at most `MAX_SUGGESTIONS_PER_RUN` (40)
become drafts. A draft anchors to the word's character range when the word
appears in the caption text on a word boundary, and is line-level otherwise.
`saveResults` skips any span that already has a suggestion, confirmed or
dismissed, or a note, so a second run proposes only new spans.

The score is the aligner's confidence that it placed the word. It is not a
pronunciation grade.

### Heard words

`saveResults` writes every word of every segment, both speakers, to R2 at
`runs/<runId>/words.json` and records the key in `runs.words_key`. Each entry is
a `HeardWord` from the contract:

```json
{ "word": "went", "startMs": 2300, "endMs": 2600, "score": 0.9 }
```

Times are on the lesson clock (`audioOffsetMs` added). A word WhisperX did not
place takes the previous word's end, and its `score` is null; a word without an
`end` ends at its start.

`GET /api/lessons/:id` gives both members `heardWordsUrl`, the
`/api/runs/<runId>/words` URL of the latest complete run that has words, or
null. The Reading tab marks passages from it
([lessons.md](lessons.md#reading-review)). Uploading a new recording deletes the
lesson's word files and clears `words_key`, because their times belong to the
old recording.

### Reviewing drafts

Drafts live in `suggestions` with status `pending`. Nothing a model produces is
written to `annotations` until a tutor confirms it.

```http
POST /api/suggestions/:id/confirm   { note?, type? }   → 201, { id }
POST /api/suggestions/:id/dismiss                       → 204
```

- **Confirm** inserts an annotation with `source: "auto"`, authored by the
  confirming tutor, and creates its review card. The note and type default to
  the draft's note and `pronunciation`. The suggestion stays, marked
  `confirmed`.
- **Dismiss** marks the suggestion `dismissed` and writes nothing else.

Both need the lesson's tutor. A suggestion that is no longer pending gets 409.

## Worker authorization

Replicate holds no session and cannot send custom headers on a webhook, so
authorization travels in the URL. Each run gets two tokens:

```text
token = HMAC-SHA256(SCORING_CALLBACK_SECRET, "<purpose>:<runId>")   # hex
```

`purpose` is `audio` or `callback`. `authorizeRun` in
[`scoring.ts`](../apps/web/src/worker/scoring.ts) checks the token before
[`routes/scoring.ts`](../apps/web/src/worker/routes/scoring.ts) reads a body or
loads a row:

| Status | Cause                                                     |
| ------ | --------------------------------------------------------- |
| 503    | `SCORING_CALLBACK_SECRET` is unset.                       |
| 401    | `run` or `token` is missing, or the token does not match. |
| 404    | The token is valid but the run does not exist.            |

A token is valid for one run and one route, so the audio token fails on the
callback route and the reverse. The secret itself is never sent anywhere.
Rotating it invalidates every outstanding token, and runs in flight expire.

`/scoring/audio` serves the lesson recording only while its run is `queued`,
`transcribing` or `scoring`, with `Cache-Control: private, no-store`.

Webhook delivery can repeat and the expiry job can race it. `moveRun` changes a
run's status only from the states it expects, so only the first delivery moves
the run on, and a late or repeated delivery gets 200 and changes nothing.

## Retry and practice scoring

Saving a take sends a job when `OPENPRONOUNCE_URL` is set: `score-retry` for a
retry, run by `scoreRetry` in [`retries.ts`](../apps/web/src/worker/retries.ts),
and `score-practice` for a practice take on a reading, run by `scorePractice` in
[`practice.ts`](../apps/web/src/worker/practice.ts).

1. The expected text is what the student was asked to say. For a retry on a note
   with a correction it is the correction. Otherwise, for a note anchored to a
   range it is that range of the line's text, and for a line-level note it is
   the whole line. For a practice take it is the reading part it reads. A take
   whose expected text is empty or longer than 600 characters is not scored, and
   neither is a take on a topic.
2. `readPronunciation` in [`pronounce.ts`](../apps/web/src/worker/pronounce.ts)
   posts one multipart request to `<OPENPRONOUNCE_URL>/pronunciation` with
   `file` (the take, as `take.webm`), `expected_text` and `lang=en`, adding
   `Modal-Key` and `Modal-Secret` when both are set.
3. The `retry_scores` row, or the `practice_takes` row itself (`scoring`, then
   `complete` or `failed`), keeps the `score`, what the recognizer heard
   (`transcript`), the expected text, and up to 12 word errors with expected and
   heard phonemes, highest confidence first. The full response is not stored.

When OpenPronounce is starting or overloaded, the job retries after 30 seconds.
Any other error retries at once. After 10 attempts the error is recorded on the
take. The score does not feed the SM-2 grade. Deleting a take deletes its score.
Deleting a note deletes its retries, and deleting an agenda item or a plan
deletes its practice takes.

Only takes are sent to OpenPronounce, never a lesson recording: the server loads
the whole waveform and runs unchunked inference, so it needs phrase-length
audio.
