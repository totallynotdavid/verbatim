import { useCallback, useEffect, useRef, useState } from "react";

/** WebM/Opus first; Safari records only MP4. */
const MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

/** A retry is one sentence, so the recorder stops itself after a minute. */
export const MAX_TAKE_MS = 60_000;

export type Take = {
  blob: Blob;
  /** Measured while recording: a MediaRecorder WebM carries no duration. */
  durationMs: number;
  /** An object URL for playback, revoked when the take is discarded or replaced. */
  url: string;
};

export type MicRecorder = {
  supported: boolean;
  recording: boolean;
  error: string | null;
  elapsedMs: number;
  take: Take | null;
  start: () => void;
  stop: () => void;
  discard: () => void;
};

function microphoneError(cause: unknown): string {
  const name = cause instanceof DOMException ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Microphone access was blocked. Allow it for this site in the address bar, then try again.";
  }
  if (name === "NotFoundError") return "No microphone was found.";
  if (name === "NotReadableError") return "The microphone is busy in another app or tab.";
  return cause instanceof Error ? cause.message : "The microphone could not start.";
}

export function useMicRecorder(maxMs = MAX_TAKE_MS): MicRecorder {
  const supported = typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const frameRef = useRef<number | null>(null);
  const urlRef = useRef<string | null>(null);

  const release = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    for (const track of recorderRef.current?.stream.getTracks() ?? []) track.stop();
    recorderRef.current = null;
  }, []);

  const dropTake = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setTake(null);
  }, []);

  useEffect(
    () => () => {
      release();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [release],
  );

  const stop = useCallback(() => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  const start = useCallback(() => {
    if (recorderRef.current) return;
    setError(null);
    dropTake();
    setElapsedMs(0);
    void (async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (cause) {
        setError(microphoneError(cause));
        return;
      }
      const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 48_000 });
      recorderRef.current = recorder;
      const chunks: Blob[] = [];
      let startedAt = 0;
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      });
      recorder.addEventListener("stop", () => {
        const durationMs = Math.round(performance.now() - startedAt);
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
        release();
        setRecording(false);
        setElapsedMs(durationMs);
        if (blob.size === 0) setError("Nothing was captured. Check which microphone is selected.");
        else {
          urlRef.current = URL.createObjectURL(blob);
          setTake({ blob, durationMs, url: urlRef.current });
        }
      });
      startedAt = performance.now();
      recorder.start();
      setRecording(true);
      const tick = () => {
        const elapsed = performance.now() - startedAt;
        setElapsedMs(elapsed);
        if (elapsed >= maxMs) {
          stop();
          return;
        }
        frameRef.current = requestAnimationFrame(tick);
      };
      frameRef.current = requestAnimationFrame(tick);
    })();
  }, [release, stop, dropTake, maxMs]);

  const discard = useCallback(() => {
    dropTake();
    setElapsedMs(0);
    setError(null);
  }, [dropTake]);

  return { supported, recording, error, elapsedMs, take, start, stop, discard };
}
