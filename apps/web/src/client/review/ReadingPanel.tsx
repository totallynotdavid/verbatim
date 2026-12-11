import { useMemo } from "react";
import type { AgendaItemView, Review } from "@verbatim/contract";
import { readPassage, type ReadSentence, type SpokenLine } from "../lib/reading";
import type { ClipPlayer } from "../lib/useClipPlayer";
import { Empty } from "../ui";
import type { Composer } from "./Transcript";

/** Each reading on the agenda, lined up with what the captions heard while the student read it. */
export function ReadingPanel(props: {
  review: Review;
  player: ClipPlayer;
  onNote: (composer: Composer) => void;
  onJump: (lineId: string) => void;
}) {
  const { review } = props;
  const readings = review.agenda.filter((item) => item.kind === "reading" && item.body);
  const spoken = useMemo(() => {
    const student = review.lines.filter((line) => line.speakerId === review.lesson.studentId);
    return student.length > 0 ? student : review.lines;
  }, [review.lines, review.lesson.studentId]);

  if (readings.length === 0) {
    return (
      <Empty title="No reading">
        <p className="muted">Add a reading on the Plan tab to see how the student read it.</p>
      </Empty>
    );
  }
  return (
    <div className="stack">
      <p className="muted">
        Marks compare the passage with the captions Meet wrote, not with the sound. A word marked misheard may
        be a caption error, so listen before you note it.
      </p>
      {readings.map((item) => (
        <PassageReview key={item.id} item={item} spoken={spoken} {...props} />
      ))}
    </div>
  );
}

function PassageReview(props: {
  item: AgendaItemView;
  spoken: readonly SpokenLine[];
  player: ClipPlayer;
  onNote: (composer: Composer) => void;
  onJump: (lineId: string) => void;
}) {
  const { item, spoken, player } = props;
  const reading = useMemo(() => readPassage(item.body ?? "", spoken), [item.body, spoken]);

  return (
    <section className="note stack-sm" aria-label={item.text}>
      <strong>{item.text}</strong>
      {!reading.found ? (
        <>
          <p className="muted">
            The captions do not hold this passage, so it was likely not read in this lesson.
          </p>
          <p className="reading-body">{item.body}</p>
        </>
      ) : (
        <>
          <p className="muted">
            {reading.heard} of {reading.total} words heard as written ·{" "}
            <span className="read-word misheard">misheard</span> ·{" "}
            <span className="read-word missed">missed</span>
          </p>
          <ol className="read-sentences">
            {reading.sentences.map((sentence, index) => {
              const key = `reading:${item.id}:${index}`;
              const { span, anchor } = sentence;
              const playing = player.playing && player.activeKey === key;
              return (
                <li key={key} className="read-sentence stack-sm">
                  <p>
                    <SentenceText sentence={sentence} />
                  </p>
                  <div className="row">
                    {span && player.status === "ready" && player.available(span) && (
                      <button
                        type="button"
                        className="button quiet small"
                        onClick={() => (playing ? player.stop() : player.play(key, span))}
                      >
                        {playing ? "Stop" : "Play"}
                      </button>
                    )}
                    {anchor && (
                      <>
                        <button
                          type="button"
                          className="button quiet small"
                          onClick={() =>
                            props.onNote({
                              lineId: anchor.lineId,
                              range: anchor.range,
                              type: "pronunciation",
                              correction: sentence.text.trim(),
                            })
                          }
                        >
                          Note
                        </button>
                        <button
                          type="button"
                          className="button quiet small"
                          onClick={() => props.onJump(anchor.lineId)}
                        >
                          Show line
                        </button>
                      </>
                    )}
                    {!span && <span className="muted">Not heard</span>}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}

function SentenceText({ sentence }: { sentence: ReadSentence }) {
  const pieces: React.ReactNode[] = [];
  let at = 0;
  for (const word of sentence.words) {
    pieces.push(sentence.text.slice(at, word.start));
    const text = sentence.text.slice(word.start, word.end);
    pieces.push(
      word.mark === "heard" ? (
        text
      ) : (
        <span
          key={word.start}
          className={`read-word ${word.mark}`}
          title={word.mark === "misheard" ? `Captions heard “${word.heard}”` : "Not in the captions"}
        >
          {text}
        </span>
      ),
    );
    at = word.end;
  }
  pieces.push(sentence.text.slice(at));
  return <>{pieces}</>;
}
