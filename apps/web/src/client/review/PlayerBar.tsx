import { useEffect, useRef, useState } from "react";
import type { LineView } from "@verbatim/contract";
import { formatClock } from "../lib/format";
import { RECORDING_KEY, type ClipPlayer } from "../lib/useClipPlayer";

const RATES = [0.75, 1, 1.25] as const;

/** The line being said at a lesson-clock time: the last one started by then. */
export function lineAt(lines: LineView[], lessonMs: number): number {
  let found = -1;
  for (const [index, line] of lines.entries()) {
    if (line.startMs > lessonMs) break;
    found = index;
  }
  return found;
}

/**
 * Plays the whole recording. While it plays and follow is on, the line being said
 * becomes the current line. The bar keeps its own playhead state, so the
 * transcript does not re-render on every time update.
 */
export function PlayerBar(props: {
  player: ClipPlayer;
  lines: LineView[];
  current: number;
  follow: boolean;
  onFollow: (follow: boolean) => void;
  onLine: (index: number) => void;
}) {
  const { player, lines } = props;
  const [positionMs, setPositionMs] = useState(0);
  const reported = useRef(-1);
  const listening = player.playing && player.activeKey === RECORDING_KEY;
  const lastLine = lines.at(-1);
  const lengthMs = player.lengthMs ?? (lastLine ? lastLine.endMs - player.offsetMs : 0);

  const { audioRef, position, offsetMs, status } = player;
  const { follow, onLine } = props;
  useEffect(() => {
    const element = audioRef.current;
    if (!element || status !== "ready") return;
    const update = () => {
      const ms = position();
      setPositionMs(ms);
      if (!follow || element.paused) return;
      const index = lineAt(lines, ms + offsetMs);
      if (index >= 0 && index !== reported.current) {
        reported.current = index;
        onLine(index);
      }
    };
    element.addEventListener("timeupdate", update);
    element.addEventListener("seeked", update);
    return () => {
      element.removeEventListener("timeupdate", update);
      element.removeEventListener("seeked", update);
    };
  }, [audioRef, position, offsetMs, status, follow, lines, onLine]);

  if (player.status !== "ready") return null;

  const fromLine = () => {
    const line = lines[props.current];
    if (line) player.playFrom(line.startMs - player.offsetMs);
  };

  return (
    <div className="player-bar" aria-label="Recording">
      <button
        type="button"
        className="button small"
        onClick={() => (listening ? player.stop() : player.playFrom(position()))}
      >
        {listening ? "Pause" : "Play"}
      </button>
      <button
        type="button"
        className="button quiet small"
        onClick={fromLine}
        title="Play from the selected line"
      >
        From line
      </button>
      <input
        className="grow"
        type="range"
        min={0}
        max={Math.max(lengthMs, 1)}
        step={100}
        value={Math.min(positionMs, lengthMs)}
        aria-label="Position in the recording"
        onChange={(event) => {
          const ms = Number(event.target.value);
          setPositionMs(ms);
          player.seek(ms);
        }}
      />
      <span className="muted player-time">
        {formatClock(positionMs)} / {formatClock(lengthMs)}
      </span>
      <div className="row" role="radiogroup" aria-label="Speed">
        {RATES.map((rate) => (
          <button
            key={rate}
            type="button"
            role="radio"
            className="chip"
            aria-checked={player.rate === rate}
            onClick={() => player.setRate(rate)}
          >
            {rate}×
          </button>
        ))}
      </div>
      <label className="row player-follow">
        <input
          type="checkbox"
          checked={props.follow}
          onChange={(event) => props.onFollow(event.target.checked)}
        />
        Follow
      </label>
    </div>
  );
}
