# Reviewing a lesson

`/` lists the pair's lessons
([`Lessons.tsx`](../apps/web/src/client/pages/Lessons.tsx)). Planned lessons
come first under **Up next**, oldest first, then past lessons, newest first.
Each row shows the title or the date, the start time, the recording's length or
"no audio", the agenda's topics and reading titles, how many notes it carries,
and a status badge. Opening a lesson goes to `/lessons/<id>`
([`ReviewPage.tsx`](../apps/web/src/client/review/ReviewPage.tsx)).

Lesson status is one of `planned`, `recording`, `processing`, `ready` and
`incomplete`. See [capture.md](capture.md) for how a lesson reaches each.

## Planning a lesson

**Plan next lesson** on `/` calls `POST /api/lessons/plan` and opens the new
plan. A plan holds a title and an agenda, and no recording. The next lesson the
extension starts records into the pair's oldest plan, so the transcript lands
next to its agenda ([capture.md](capture.md#how-it-works)).

- **Title.** Either person renames a lesson, planned or past, with
  `PATCH /api/lessons/:id`. A title is at most 120 characters. A blank title
  clears it, and the lesson shows its date instead.
- **Agenda.** Either person adds items, before the lesson or after it
  ([`agenda.ts`](../apps/web/src/worker/agenda.ts),
  [`AgendaPanel.tsx`](../apps/web/src/client/review/AgendaPanel.tsx)). An item
  is a **topic** of at most 300 characters, or a **reading**: a title and the
  passage the student reads aloud, at most 6000 characters. A lesson holds at
  most 30 items. Both people see every item; only its author edits or removes
  it. The routes are `POST /api/lessons/:id/agenda`, `PATCH /api/agenda/:id` and
  `DELETE /api/agenda/:id`.
- **Practice takes.** Either person records takes on an item at home
  ([`practice.ts`](../apps/web/src/worker/practice.ts),
  [`Takes.tsx`](../apps/web/src/client/review/Takes.tsx)). A topic take is free
  speech and is not scored. A reading is split by `readingParts` in
  [`packages/contract`](../packages/contract/src/index.ts) into paragraphs, and
  a paragraph longer than 600 characters into runs of whole sentences. A take
  reads one part, and its score is shown under that part
  ([scoring.md](scoring.md#retry-and-practice-scoring)). A take whose part no
  longer matches the edited reading is listed under "Takes on an earlier
  version". `POST /api/agenda/:id/takes?durationMs=&part=` takes the audio as
  the body, at most 10 MB and 3 minutes, and `part` only for a reading. An item
  holds at most 50 takes. `DELETE /api/practice/:id` removes a take. Deleting
  the item or the plan deletes its takes and their audio.
- **Deleting.** **Delete plan** calls `DELETE /api/lessons/:id`. Only a planned
  lesson can be deleted; any other gets 409.

## Searching lessons

The search box on `/` calls `GET /api/search?q=` once the query has two
characters ([`search.ts`](../apps/web/src/worker/search.ts)). It matches the
query literally, ignoring ASCII case, across the viewer's lessons:

| Kind     | Matches                                                               |
| -------- | --------------------------------------------------------------------- |
| `title`  | A lesson title.                                                       |
| `agenda` | A topic, a reading title, or a reading passage shown as an excerpt.   |
| `line`   | A transcript line.                                                    |
| `note`   | A note's text or its correction. The hit shows whichever one matched. |

Each kind returns at most 20 hits, newest lesson first. A line or note hit opens
the lesson at that line with `?line=<id>`.

## The review screen

The transcript fills the main pane, grouped by speaker. The title above it is
editable. The side pane holds these tabs: **Notes**, **Plan** (the agenda),
**Reading** when the agenda has a reading ([Reading review](#reading-review)),
**Interview** ([interview.md](interview.md)) and, once the lesson has been
analysed, **Suggestions** ([scoring.md](scoring.md)). Each tab label carries its
count.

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
- **Model recording.** Under a note, its author can click **Record how to say
  it** and record the words as they should sound, up to 30 seconds. After a
  preview, **Keep recording** saves it, **Record again** replaces it and
  **Remove recording** deletes it. The other person sees a player only
  ([`ModelTake.tsx`](../apps/web/src/client/review/ModelTake.tsx)). The routes
  are `PUT`, `GET` and `DELETE /api/annotations/:id/model`; `PUT` takes the raw
  audio body with `?durationMs=`, at most 3 MB.
- Both people see both people's notes. Only a note's author can edit or delete
  it. Deleting a note deletes its card, retries, model recording and their
  audio.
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

## Reading review

The **Reading** tab compares each reading on the agenda with what the student
said ([`ReadingPanel.tsx`](../apps/web/src/client/review/ReadingPanel.tsx),
[`reading.ts`](../apps/web/src/client/lib/reading.ts)). It aligns the passage's
words with the word alignment in
[`align.ts`](../apps/web/src/client/lib/align.ts). Talk before and after the
reading costs nothing. The words it aligns against come from one of two sources:

- **The recording**, when the lesson has an analysis with heard words
  ([scoring.md](scoring.md#heard-words)). The tab uses the words WhisperX heard
  within 1.5 seconds of the student's lines, or of every line when the student
  has none.
- **The captions** of the student's lines, or of every line when the student has
  none. The tab uses them when no analysis has run, while the words load, and
  when they fail to load.

Each sentence of the passage shows:

- its words marked **misheard** (the source holds another word, shown on hover),
  **missed** (the source holds nothing for it), or, from the recording only,
  **unclear** (said as written, with an alignment score below
  `UNCLEAR_WORD_SCORE`, 0.35, in the contract);
- **Play**, which plays the recording over the sentence: from its first to its
  last heard word, or from the first to the last caption line it was heard in;
- **Note**, which opens the composer on the line holding most of the sentence,
  anchored to those words, typed `pronunciation`, with the passage sentence as
  the better wording. The student's retry is scored against that sentence
  ([study-loop.md](study-loop.md));
- **Show line**, which moves the transcript to that line.

A note anchors where the captions place the sentence, or else on the line
nearest the heard words. A sentence is placed only when at least one of its
words was heard as written.

Caption marks compare text with Meet's captions, not with the sound. A misheard
mark can be a caption error, so the tab asks the tutor to listen before noting
it. When under 30% of a passage's words were heard, the tab says the passage was
likely not read in this lesson and shows it plain.
