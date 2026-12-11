import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioRef } from "@verbatim/contract";
import { clipWindow } from "./clip";

export type PlayerStatus = "absent" | "loading" | "ready" | "error";

export type ClipPlayer = {
  /** Attach to an `<audio>` element the page renders. */
  audioRef: React.RefObject<HTMLAudioElement | null>;
  status: PlayerStatus;
  error: string | null;
  playing: boolean;
  /** The clip playing, or the last one played. */
  activeKey: string | null;
  play: (key: string, line: { startMs: number; endMs: number }) => void;
  /** Plays the recording from a point, in recording ms, to its end, under RECORDING_KEY. */
  playFrom: (recordingMs: number) => void;
  /** Moves the playhead without starting or stopping playback. */
  seek: (recordingMs: number) => void;
  /** The playhead in recording ms; read it on the element's timeupdate. */
  position: () => number;
  stop: () => void;
  available: (line: { startMs: number; endMs: number }) => boolean;
  rate: number;
  setRate: (rate: number) => void;
  /** Lesson-clock ms at the recording's start: lesson ms = recording ms + offsetMs. */
  offsetMs: number;
  /** The recording's length, once known. */
  lengthMs: number | null;
};

export const RECORDING_KEY = "recording";

const PROBE_TIMEOUT_MS = 3000;
const PROBE_SECONDS = 1e7;

/**
 * Plays padded clips of one recording. The file is fetched once into a blob, so
 * every seek is local. A MediaRecorder WebM has no duration in its header: the
 * player seeks past the end once to make the browser scan it, and clips use the
 * duration the extension measured.
 */
export function useClipPlayer(audio: AudioRef | null): ClipPlayer {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopAtRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const [status, setStatus] = useState<PlayerStatus>(audio ? "loading" : "absent");
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [rate, setRate] = useState(1);
  const [mediaLengthMs, setMediaLengthMs] = useState<number | null>(null);
  const url = audio?.url ?? null;

  const cancelFrame = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
  }, []);

  const stop = useCallback(() => {
    stopAtRef.current = null;
    cancelFrame();
    audioRef.current?.pause();
    setPlaying(false);
  }, [cancelFrame]);

  // Either timeupdate or a frame can lag on its own, so both enforce the clip end.
  const enforceEnd = useCallback(() => {
    const element = audioRef.current;
    const stopAt = stopAtRef.current;
    if (element && stopAt !== null && element.currentTime >= stopAt) stop();
  }, [stop]);

  useEffect(() => {
    const element = audioRef.current;
    if (url === null || !element) {
      setStatus("absent");
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    let probed = false;
    setStatus("loading");
    setError(null);
    setMediaLengthMs(null);

    const ready = () => {
      if (Number.isFinite(element.duration)) setMediaLengthMs(element.duration * 1000);
      setStatus("ready");
    };
    const onMetadata = () => {
      if (Number.isFinite(element.duration) || probed) {
        ready();
        return;
      }
      probed = true;
      const finish = () => {
        window.clearTimeout(timer);
        element.removeEventListener("durationchange", onResolved);
        element.removeEventListener("seeked", onResolved);
        element.currentTime = 0;
        ready();
      };
      const onResolved = () => {
        if (Number.isFinite(element.duration) || element.currentTime > 0) finish();
      };
      const timer = window.setTimeout(finish, PROBE_TIMEOUT_MS);
      element.addEventListener("durationchange", onResolved);
      element.addEventListener("seeked", onResolved);
      element.currentTime = PROBE_SECONDS;
    };
    const onTime = () => enforceEnd();
    const onPause = () => {
      cancelFrame();
      setPlaying(false);
    };
    const onError = () => {
      if (!element.currentSrc) return;
      setStatus("error");
      setError("This browser could not play the recording.");
    };
    element.addEventListener("loadedmetadata", onMetadata);
    element.addEventListener("timeupdate", onTime);
    element.addEventListener("pause", onPause);
    element.addEventListener("ended", onPause);
    element.addEventListener("error", onError);

    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal, credentials: "same-origin" });
        if (!response.ok) throw new Error(`The recording could not be loaded (${response.status}).`);
        objectUrl = URL.createObjectURL(await response.blob());
        element.src = objectUrl;
        element.load();
      } catch (cause) {
        if (controller.signal.aborted) return;
        setStatus("error");
        setError(cause instanceof Error ? cause.message : "The recording could not be loaded.");
      }
    })();

    return () => {
      controller.abort();
      cancelFrame();
      stopAtRef.current = null;
      element.removeEventListener("loadedmetadata", onMetadata);
      element.removeEventListener("timeupdate", onTime);
      element.removeEventListener("pause", onPause);
      element.removeEventListener("ended", onPause);
      element.removeEventListener("error", onError);
      element.pause();
      element.removeAttribute("src");
      element.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, enforceEnd, cancelFrame]);

  const offsetMs = audio?.offsetMs ?? 0;
  const durationMs = audio?.durationMs ?? null;

  const available = useCallback(
    (line: { startMs: number; endMs: number }) => clipWindow(line, { offsetMs, durationMs }).available,
    [offsetMs, durationMs],
  );

  // A load resets playbackRate to defaultPlaybackRate, so both are set.
  useEffect(() => {
    const element = audioRef.current;
    if (!element) return;
    element.defaultPlaybackRate = rate;
    element.playbackRate = rate;
  }, [rate]);

  const start = useCallback(
    (key: string, from: number, stopAt: number | null) => {
      const element = audioRef.current;
      if (!element) return;
      cancelFrame();
      setActiveKey(key);
      stopAtRef.current = stopAt;
      element.currentTime = from;
      element
        .play()
        .then(() => {
          setPlaying(true);
          const tick = () => {
            enforceEnd();
            frameRef.current = audioRef.current?.paused ? null : requestAnimationFrame(tick);
          };
          frameRef.current = requestAnimationFrame(tick);
        })
        .catch((cause: unknown) => {
          stopAtRef.current = null;
          setPlaying(false);
          setError(cause instanceof Error ? cause.message : "Playback was blocked.");
        });
    },
    [cancelFrame, enforceEnd],
  );

  const play = useCallback(
    (key: string, line: { startMs: number; endMs: number }) => {
      if (status !== "ready") return;
      const clip = clipWindow(line, { offsetMs, durationMs });
      if (!clip.available) {
        setActiveKey(key);
        stop();
        return;
      }
      start(key, clip.start, clip.end);
    },
    [status, offsetMs, durationMs, stop, start],
  );

  const playFrom = useCallback(
    (recordingMs: number) => {
      if (status === "ready") start(RECORDING_KEY, Math.max(0, recordingMs) / 1000, null);
    },
    [status, start],
  );

  const seek = useCallback((recordingMs: number) => {
    const element = audioRef.current;
    if (element) element.currentTime = Math.max(0, recordingMs) / 1000;
  }, []);

  const position = useCallback(() => (audioRef.current?.currentTime ?? 0) * 1000, []);

  return {
    audioRef,
    status,
    error,
    playing,
    activeKey,
    play,
    playFrom,
    seek,
    position,
    stop,
    available,
    rate,
    setRate,
    offsetMs,
    lengthMs: durationMs ?? mediaLengthMs,
  };
}
