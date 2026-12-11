# Mock-interview coaching

The second half of a lesson can be a mock interview. Verbatim lets the tutor
keep a bank of questions, tag the part of a transcript that answers one, and
write structured feedback on that answer. None of it needs the extension or a
microphone.

## The question bank

`/questions` lists every question, newest first, with the number of tagged
answers that cite it. A field filters the list by text, tag or topic. The tutor
can create, edit and delete questions. The student sees the same list without
the controls ([`Questions.tsx`](../apps/web/src/client/pages/Questions.tsx)).

| Field        | Values                                                                |
| ------------ | --------------------------------------------------------------------- |
| `topic`      | `algorithms`, `system-design`, `behavioral`, `fundamentals`           |
| `difficulty` | `easy`, `medium`, `hard`                                              |
| `prompt`     | The question as spoken, at most 2000 characters.                      |
| `tags`       | At most 8 tags of at most 32 characters. Lowercased and deduplicated. |

A question that a segment cites cannot be deleted. The error names how many
segments use it; untag them first. The routes are `GET /api/questions`,
`POST /api/questions`, `PATCH /api/questions/:id` and
`DELETE /api/questions/:id`. The writes are in
[`interview.ts`](../apps/web/src/worker/interview.ts) and require
`role === "tutor"`.

## Tagging an answer

1. Open a lesson as its tutor and select text across two or more lines: the
   question and the answer that follows. The side pane switches to the
   **Interview** tab, which reads "Tag lines X to Y as an answer".
2. Pick the question in the select, then **Tag answer**. The button stays
   disabled until a question is picked. With an empty bank, the tab links to
   `/questions` instead.
3. The tagged lines carry an accent rule on their left, and the **Interview**
   tab's count goes up
   ([`InterviewPanel.tsx`](../apps/web/src/client/review/InterviewPanel.tsx)).

Segments cannot overlap, because one run of lines answers one question. A tag
that crosses an existing segment is refused. A selection inside one line opens
the note composer instead. On a tagged answer, the question select retags it,
and **Remove answer** deletes the segment and its rubric after a confirmation.

A segment (`segments`) stores its first and last line ids and the `order` of
each. `order` never changes after a line is written, so the cached bounds stay
valid. `POST /api/lessons/:id/segments` takes `questionId`, `startLineId` and
`endLineId` in either order and normalizes them. `PATCH /api/segments/:id`
retags or moves a segment; a move needs both lines. `DELETE /api/segments/:id`
removes it.

## Rubric feedback

Open the **Interview** tab. Each segment shows its topic, a "Lines a–b" button
that moves the transcript to its first line, its question and its rubric. The
tutor rates four dimensions:

- structure
- conciseness
- tradeoffs
- vocabulary

Each takes a rating, **Strong**, **Developing** or **Needs work** (`strong`,
`developing`, `needs-work`), and an optional note of at most 1000 characters.
Clicking the selected rating clears it. A blank dimension means "not assessed".

**Save rubric** sends `PUT /api/segments/:id/rubric`, which replaces the whole
rubric, so a dimension cleared in the form is stored empty. A save with nothing
in any dimension is refused. **Clear rubric**
(`DELETE /api/segments/:id/rubric`) is how feedback goes away and keeps the
segment. The rubric is a column of its segment. The student sees every segment
and every dimension read-only, or "Not scored yet."

## Access

| Operation                                   | Who                                                                              |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| Read the bank, segments and rubrics         | Any signed-in user for the bank. Members of the lesson for segments and rubrics. |
| Write questions                             | A signed-in user whose role is `tutor` (`requireTutor`).                         |
| Tag, retag, untag, write or remove a rubric | The lesson's tutor (`tutorLesson`).                                              |

See [auth.md](auth.md#who-can-read-and-write-what).

Interview notes are separate from lesson notes. Segments and rubrics are never
`annotations`, so they never create review cards.
