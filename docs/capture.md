# Capturing a lesson

The Chrome extension in [`apps/extension`](../apps/extension) records a Google
Meet call: the live captions and one mixed audio file of the call and the local
microphone. It is Chrome-only (Manifest V3, `tabCapture`, offscreen documents).
[WXT](https://wxt.dev) generates the manifest from
[`wxt.config.ts`](../apps/extension/wxt.config.ts); there is no `manifest.json`
in the source tree.

## Record a lesson

1. Connect the extension at `/setup/extension`, which setup shows after the
   recording question, or at `/connect`. The extension opens
   `/connect?from=extension` by itself when it has no working token, and closes
   that tab once connected. The page issues an API token, hands it to the
   extension, and says "Connected". Both pages ping the extension again when
   their tab regains focus, so installing it in another tab is noticed without a
   reload.
2. Join a Meet call and turn captions on with the **CC** button. The extension
   reads Meet's caption panel; it does no speech recognition of its own. A
   "Verbatim" panel appears at the bottom right.
3. Click **Allow microphone** at `/setup/microphone`, or **Enable microphone**
   in the panel, and allow the prompt in the tab that opens. The grant is for
   the extension's own origin, in a separate page, because Chrome does not show
   microphone prompts in offscreen documents. Without it the recording holds the
   other participant but not you.
4. In the Meet tab, click the Verbatim toolbar icon or press **Alt+Shift+V**.
   That one gesture starts the lesson with captions and audio. Chrome allows tab
   capture only on a tab where the user has invoked the extension, through its
   toolbar icon or its `_execute_action` shortcut; a click inside the injected
   panel does not count. Chrome lets the user change the shortcut at
   `chrome://extensions/shortcuts`.
5. Talk, then click **Stop lesson** in the panel. While recording the panel says
   "Audio: this call and your microphone." and the toolbar icon carries a red
   **REC** badge. Tab capture mutes the tab, so the extension routes the
   captured audio back to your speakers.
6. The lesson appears in the site's lesson list. A finished lesson has status
   `ready`, an `audio_key`, an `audio_duration_ms`, and an `audio_offset_ms`.
   Inspect them from `apps/web` with
   `bunx wrangler d1 execute DB --local --command "select * from lessons"`.

## What the panel tells you

| Situation                                        | Behavior                                                                                                                                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lesson started from the panel's **Start lesson** | Captions are captured. The panel says "No audio: press Alt+Shift+V or click the Verbatim toolbar icon to record this call." The icon or shortcut then starts audio mid-lesson.             |
| Toolbar icon used before connecting              | The extension opens `/connect?from=extension`. The tab stays allowed for capture, so the panel's **Start lesson** then records audio too.                                                  |
| Toolbar icon used outside Meet                   | The extension opens the site.                                                                                                                                                              |
| Audio started late                               | `audioOffsetMs` holds the gap between the lesson start and the first audio sample.                                                                                                         |
| Lesson ends with no recording                    | The lesson is closed as `incomplete` instead of `ready`.                                                                                                                                   |
| Upload fails                                     | The recording is kept, the panel offers **Retry saving audio**, and the lesson stays `processing` until it uploads.                                                                        |
| Token refused                                    | The panel says "Verbatim rejected this browser's key. Reconnect to keep uploading." Its **Reconnect** button reopens `/connect`. Captured lines stay queued and upload after reconnecting. |

## How it works

- **Starting.** **Start lesson** calls `POST /api/lessons`, which refuses unless
  both paired users have answered yes to recording at that moment. See
  [auth.md](auth.md#consent). When the pair has a planned lesson, the oldest one
  becomes the recording lesson and keeps its title and agenda; otherwise a new
  lesson starts ([lessons.md](lessons.md#planning-a-lesson)).
- **Captions.**
  [`content/captions.ts`](../apps/extension/src/content/captions.ts) watches the
  caption panel and emits a row once its text settles. Rows become lines by
  these rules:
  - A row is emitted once its text has not changed for 1.5 seconds. Its
    `startMs` is when the row first appeared and its `endMs` is its last change.
  - Text Meet appends to an emitted row becomes a new line holding only the new
    words. It starts where the previous line ended.
  - A row Meet reuses for another speaker, a row Meet removes, and every row
    still open on **Stop lesson** are emitted at once.
  - A line with the same speaker and text as one emitted in the last 10 seconds
    is dropped, because Meet sometimes tears a row down and redraws it.
  - The panel is found by an ARIA region whose label names captions in English,
    Spanish, Portuguese, French or German, and rows by Meet's class names or,
    failing that, by the speaker's avatar. Meet's buttons in the panel are never
    captured.

  The service worker batches rows (up to 50, flushed every 4 seconds) into
  `POST /api/lessons/:id/lines`. Each row carries an `order`, and
  [`appendLines`](../apps/web/src/worker/lessons.ts) skips an `order` the lesson
  already holds, so a retried batch inserts nothing twice. It returns
  `{ inserted, skipped }` and refuses with 409 once the lesson stops recording.
  A caption's speaker label is matched to the tutor or student whose name is the
  same, ignoring case.

- **Audio.** The offscreen document
  ([`offscreen/recorder.ts`](../apps/extension/src/offscreen/recorder.ts)) mixes
  the tab stream and the microphone into one `MediaRecorder` stream at 32 kbps
  WebM/Opus, about 14 MB an hour. It buffers the whole lesson and uploads once
  on **Stop lesson**: `POST /api/lessons/:id/finish`, then
  `PUT /api/lessons/:id/audio?durationMs=&offsetMs=` with the WebM as the body.
  The upload needs a `Content-Length` (411 without one) and at most 100 MB (413
  above it). A new upload replaces the old recording. A lesson whose recording
  never arrives is closed with `POST /api/lessons/:id/abandon-audio`.
- **Time.** A line's `startMs` and `endMs` share one origin with the recording:
  the instant the service worker starts the lesson. To seek the audio to a line,
  use `startMs - audioOffsetMs`. WebM written by `MediaRecorder` carries no
  duration, so `audioDurationMs` is stored on the lesson.
- **Token.** `/connect` issues an API token named "Chrome extension" (see
  [auth.md](auth.md#api-tokens)). The extension stores it with the origin of the
  page that sent it
  ([`background/auth.ts`](../apps/extension/src/background/auth.ts)) and sends
  every API call there. The token does not expire. A 401 marks it rejected, and
  only a new handoff replaces it. Revoking it in Settings disconnects the
  extension.

## Configuration

| Variable         | Default                      | Meaning                                        |
| ---------------- | ---------------------------- | ---------------------------------------------- |
| `WXT_WEB_ORIGIN` | `https://verbatim.rising.sh` | Site the extension opens to connect, at build. |

`externally_connectable` in `wxt.config.ts` lists
`https://verbatim.rising.sh/*`, and in every build except the store and site
packages also `http://localhost/*`. A site on any other origin cannot hand over
a token until it is added there.

## Installing from the site

Until the extension is on the Chrome Web Store, users load it unpacked. The
`deploy` script in `apps/web` runs `bun run extension:zip`, which builds
`bun run zip:site` in `apps/extension` and copies the zip into the site's assets
as `/verbatim-extension.zip`. The site package keeps the manifest `key`, so it
gets `EXTENSION_ID`, and lists only `https://verbatim.rising.sh/*`.

`/setup/extension` and `/connect` show the steps when they find no extension
([`InstallSteps.tsx`](../apps/web/src/client/pages/InstallSteps.tsx)): download
the zip, unzip it, open `chrome://extensions`, turn on Developer mode, and load
the folder with **Load unpacked**. The page then finds the extension when its
tab regains focus.

If Meet's Content-Security-Policy interferes with the WXT dev server's reload
client, run `bun run build` in `apps/extension` and reload the extension in
`chrome://extensions`.

## Chrome Web Store

`bun run zip` in `apps/extension` builds the store package
`.output/verbatim-capture-<version>-chrome-store.zip`. CI builds the same file
on every push and attaches it to the run as an artifact of that name. The store
package differs from `bun run build` in two ways:

- Its manifest has no `key`. The store refuses a package that carries one and
  assigns the extension its own ID.
- It lists only `https://verbatim.rising.sh/*` in `host_permissions` and
  `externally_connectable`.

The site messages the extension by ID: `EXTENSION_ID` in
[`@verbatim/contract`](../packages/contract/src/index.ts). Chrome derives that
ID from the public key, and a test checks that `EXTENSION_ID` matches
`EXTENSION_KEY` in `wxt.config.ts`. After the first upload, copy the item's
public key from the store dashboard into `EXTENSION_KEY` and its ID into
`EXTENSION_ID`. Unpacked builds then get the store's ID too.

Raise `version` in
[`apps/extension/package.json`](../apps/extension/package.json) before each
upload; the store refuses a version it has seen.

The listing's privacy policy is `https://verbatim.rising.sh/privacy`, which
renders without an account
([`Privacy.tsx`](../apps/web/src/client/pages/Privacy.tsx)). It states what the
site and the extension store and which services receive the data. Change it in
the same change as anything that alters either.
