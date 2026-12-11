/** Meet timestamps mark settled caption text, not speech boundaries, so a clip is padded. */
export const CLIP_PADDING_MS = 250;

export type Clip = {
  /** Seconds into the recording. */
  start: number;
  end: number;
  /** Whether the unpadded line overlaps the recording at all. */
  available: boolean;
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** Maps a line's lesson-clock times to recording time through the recording's offset. */
export function clipWindow(
  line: { startMs: number; endMs: number },
  audio: { offsetMs: number; durationMs: number | null },
): Clip {
  const limit = audio.durationMs && audio.durationMs > 0 ? audio.durationMs / 1000 : Number.POSITIVE_INFINITY;
  const start = clamp((line.startMs - audio.offsetMs - CLIP_PADDING_MS) / 1000, 0, limit);
  const end = clamp((line.endMs - audio.offsetMs + CLIP_PADDING_MS) / 1000, start, limit);
  // Padding alone must not make a line outside the recording playable.
  const available = line.endMs - audio.offsetMs > 0 && (line.startMs - audio.offsetMs) / 1000 < limit;
  return { start, end, available };
}
