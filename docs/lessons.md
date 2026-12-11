# Reviewing a lesson

`/` lists the pair's lessons, newest first. Each row shows the date, the start
time, the recording's length or "no audio", how many notes it carries, and a
status badge. Opening a lesson goes to `/lessons/<id>`
([`ReviewPage.tsx`](../apps/web/src/client/review/ReviewPage.tsx)).

Lesson status is one of `recording`, `processing`, `ready` and `incomplete`. See
[capture.md](capture.md) for how a lesson reaches each.

## The review screen

The transcript fills the main pane, grouped by speaker. The side pane holds
three tabs: **Notes**, **Interview** ([interview.md](interview.md)) and, once
the lesson has been analysed, **Suggestions** ([scoring.md](scoring.md)). Each
tab label carries its count.

| Action                          | Result                                              |
| ------------------------------- | --------------------------------------------------- |
| Click a line's time             | Plays that line and stops at the end of the clip.   |
| `j` / `↓`, `k` / `↑`            | Move to the next or previous line.                  |
| `space`                         | Plays the current line, or stops it.                |
| `p`                             | Plays the recording on from the playhead, or stops. |
| `n`                             | Opens the note composer on the whole current line.  |
| Select words inside one line    | Opens the note composer anchored to the selection.  |
| Select across two or more lines | The tutor tags them as an interview answer.         |
| **Note** button on a line       | Opens the note composer on the whole line.          |

In the composer, `Ctrl+Enter` saves and `Escape` closes. The shortcuts are
ignored while typing in a field and when a modifier key is held
([`useKeys.ts`](../apps/web/src/client/lib/useKeys.ts)).

## Notes

A note has one of six types, each with its own highlight colour:
`pronunciation`, `grammar`, `word-choice`, `filler`, `interview-structure`,
`technical`. The composer is `NoteComposer` in
[`Transcript.tsx`](../apps/web/src/client/review/Transcript.tsx).

- A note anchors to a character range inside one line (`charStart`, `charEnd`),
  or to the whole line when it has none. Transcript text never changes after it
  is written, so ranges stay valid. A range that covers the whole line is stored
  as no range.
- A note's text is optional and at most 2000 characters
  ([`annotations.ts`](../apps/web/src/worker/annotations.ts)). The type, the
  marked words and a correction can say enough on their own. The routes are
  `POST /api/lessons/:id/annotations`, `PATCH /api/annotations/:id` (type, text
  or correction; the anchor never moves) and `DELETE /api/annotations/:id`.
- **Better wording.** The composer's second field starts as the marked words.
  Rewriting them proposes a correction of at most 600 characters, and the field
  shows the change as a word diff: added words green, removed words struck
  through. Left as is, the note proposes none. The notes panel shows a
  correction the same way, after "Better:", and its edit form changes it
  ([`Correction.tsx`](../apps/web/src/client/review/Correction.tsx),
  [`wordDiff.ts`](../apps/web/src/client/lib/wordDiff.ts)). A retry of a note
  with a correction is scored against it; see [study-loop.md](study-loop.md).
- Both people see both people's notes. Only a note's author can edit or delete
  it. Deleting a note deletes its card, retries and their recordings.
- Every note creates one review card for the student. See
  [study-loop.md](study-loop.md).
- A note's `source` is `tutor` for typed notes and `auto` for a suggestion the
  tutor confirmed. A confirmed note reads "Confirmed suggestion" where a typed
  note names its author.

## Playback

`GET /api/lessons/:id` ([`review.ts`](../apps/web/src/worker/review.ts)) returns
the transcript, notes and the audio URL `/api/lessons/:id/audio`
([auth.md](auth.md#recording-audio)). The page downloads the recording once into
a blob and plays every clip from it, so clicking through lines makes no further
requests.

- **Clip window.** [`clip.ts`](../apps/web/src/client/lib/clip.ts) maps a line's
  `startMs` and `endMs` to audio time by subtracting `audioOffsetMs` and adds
  250 ms (`CLIP_PADDING_MS`) on each side. Meet stamps a caption when its text
  settles, so the padding keeps word onsets and endings inside the clip.
- **Stopping.**
  [`useClipPlayer.ts`](../apps/web/src/client/lib/useClipPlayer.ts) pauses at
  the end of a clip from both `timeupdate` and a `requestAnimationFrame` loop,
  because either can be delayed or suspended on its own.
- **Duration.** WebM from `MediaRecorder` has no duration in its header, so the
  player uses `audioDurationMs` from the session. When the browser reports a
  non-finite duration, the player seeks far past the end once to make it scan
  the file, with a 3 second timeout.
- **Whole recording.** The bar above the transcript
  ([`PlayerBar.tsx`](../apps/web/src/client/review/PlayerBar.tsx)) plays the
  recording on without stopping, from the playhead or from the current line. It
  seeks, plays at 0.75×, 1× or 1.25×, and with **Follow** checked moves the
  current line to the one being spoken. The speed applies to clips as well.
- **Lines outside the recording.** If audio started late, the time button of an
  earlier line is disabled and reads "No audio for this line" on hover, instead
  of playing whatever is at second zero.
