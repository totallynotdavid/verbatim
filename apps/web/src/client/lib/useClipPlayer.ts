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
  stop: () => void;
  available: (line: { startMs: number; endMs: number }) => boolean;
};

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

    const onMetadata = () => {
      if (Number.isFinite(element.duration) || probed) {
        setStatus("ready");
        return;
      }
      probed = true;
      const finish = () => {
        window.clearTimeout(timer);
        element.removeEventListener("durationchange", onResolved);
        element.removeEventListener("seeked", onResolved);
        element.currentTime = 0;
        setStatus("ready");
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

  const play = useCallback(
    (key: string, line: { startMs: number; endMs: number }) => {
      const element = audioRef.current;
      if (!element || status !== "ready") return;
      const clip = clipWindow(line, { offsetMs, durationMs });
      setActiveKey(key);
      if (!clip.available) {
        stop();
        return;
      }
      cancelFrame();
      stopAtRef.current = clip.end;
      element.currentTime = clip.start;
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
    [status, offsetMs, durationMs, stop, cancelFrame, enforceEnd],
  );

  return { audioRef, status, error, playing, activeKey, play, stop, available };
}
