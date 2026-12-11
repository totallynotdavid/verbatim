import { useMemo } from "react";
import type { AgendaItemView, HeardWord, Review } from "@verbatim/contract";
import { api } from "../lib/api";
import {
  readPassage,
  readPassageFromAudio,
  type ReadSentence,
  type ReadWord,
  type SpokenLine,
} from "../lib/reading";
import type { ClipPlayer } from "../lib/useClipPlayer";
import { useResource } from "../lib/useResource";
import { Empty } from "../ui";
import type { Composer } from "./Transcript";

type PanelProps = {
  review: Review;
  player: ClipPlayer;
  onNote: (composer: Composer) => void;
  onJump: (lineId: string) => void;
};

/**
 * Each reading on the agenda, lined up with what was heard while the student read it: the
 * recording's WhisperX words once an analysis has run, the captions until then.
 */
export function ReadingPanel(props: PanelProps) {
  const url = props.review.heardWordsUrl;
  return url === null ? (
    <Readings {...props} heard={null} />
  ) : (
    <HeardReadings key={url} url={url} {...props} />
  );
}

/** Shows the caption marks while the words load, and keeps them if the words fail to load. */
function HeardReadings(props: PanelProps & { url: string }) {
  const { url, ...rest } = props;
  const words = useResource(() => api.heardWords(url));
  return <Readings {...rest} heard={words.data} />;
}

function Readings(props: PanelProps & { heard: readonly HeardWord[] | null }) {
  const { review, heard } = props;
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
      {heard === null ? (
        <p className="muted">
          Marks compare the passage with the captions Meet wrote, not with the sound. A word marked misheard
          may be a caption error, so listen before you note it.
          {review.analysis && " Find likely slips on the Suggestions tab to mark it from the recording."}
        </p>
      ) : (
        <p className="muted">
          Marks compare the passage with what WhisperX heard in the recording. A word marked unclear was said
          as written but did not come through clearly, so listen before you note it.
        </p>
      )}
      {readings.map((item) => (
        <PassageReview key={item.id} item={item} spoken={spoken} {...props} />
      ))}
    </div>
  );
}

function PassageReview(props: {
  item: AgendaItemView;
  spoken: readonly SpokenLine[];
  heard: readonly HeardWord[] | null;
  player: ClipPlayer;
  onNote: (composer: Composer) => void;
  onJump: (lineId: string) => void;
}) {
  const { item, spoken, heard, player } = props;
  const reading = useMemo(
    () =>
      heard === null
        ? readPassage(item.body ?? "", spoken)
        : readPassageFromAudio(item.body ?? "", heard, spoken),
    [item.body, spoken, heard],
  );
  const source = heard === null ? "captions" : "recording";

  return (
    <section className="note stack-sm" aria-label={item.text}>
      <strong>{item.text}</strong>
      {!reading.found ? (
        <>
          <p className="muted">
            {source === "captions" ? "The captions do not hold" : "The recording does not hold"} this passage,
            so it was likely not read in this lesson.
          </p>
          <p className="reading-body">{item.body}</p>
        </>
      ) : (
        <>
          <p className="muted">
            {reading.heard} of {reading.total} words heard as written ·{" "}
            {heard !== null && (
              <>
                <span className="read-word unclear">unclear</span> ·{" "}
              </>
            )}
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
                    <SentenceText sentence={sentence} source={source} />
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

function wordTitle(word: ReadWord, source: "captions" | "recording"): string {
  const who = source === "captions" ? "Captions" : "WhisperX";
  if (word.mark === "missed") return `Not in the ${source}`;
  if (word.mark === "misheard") return `${who} heard “${word.heard}”`;
  return `Said as written, model confidence ${Math.round((word.score ?? 0) * 100)}%`;
}

function SentenceText({ sentence, source }: { sentence: ReadSentence; source: "captions" | "recording" }) {
  const pieces: React.ReactNode[] = [];
  let at = 0;
  for (const word of sentence.words) {
    pieces.push(sentence.text.slice(at, word.start));
    const text = sentence.text.slice(word.start, word.end);
    pieces.push(
      word.mark === "heard" ? (
        text
      ) : (
        <span key={word.start} className={`read-word ${word.mark}`} title={wordTitle(word, source)}>
          {text}
        </span>
      ),
    );
    at = word.end;
  }
  pieces.push(sentence.text.slice(at));
  return <>{pieces}</>;
}
