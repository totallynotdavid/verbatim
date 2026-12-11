/** Character ranges inside a transcript line, which never changes after capture. */

export type TextRange = { start: number; end: number };

/** Trims whitespace off a selection. A range that covers the whole line becomes null: a line note. */
export function trimRange(text: string, range: TextRange): TextRange | null {
  let start = Math.max(0, Math.min(range.start, range.end));
  let end = Math.min(text.length, Math.max(range.start, range.end));
  while (start < end && /\s/.test(text[start] ?? "")) start++;
  while (end > start && /\s/.test(text[end - 1] ?? "")) end--;
  if (start >= end || (start === 0 && end === text.length)) return null;
  return { start, end };
}

export type Piece<T> = { text: string; start: number; covering: T[] };

/** Cuts a line at every range boundary, so each piece knows the ranges over it. */
export function splitByRanges<T extends TextRange>(text: string, ranges: readonly T[]): Piece<T>[] {
  const usable = ranges.filter(
    (range) => range.start >= 0 && range.end <= text.length && range.start < range.end,
  );
  const cuts = [
    ...new Set([0, text.length, ...usable.flatMap((range) => [range.start, range.end])]),
  ].toSorted((a, b) => a - b);
  const pieces: Piece<T>[] = [];
  for (let index = 0; index < cuts.length - 1; index++) {
    const start = cuts[index] as number;
    const end = cuts[index + 1] as number;
    pieces.push({
      text: text.slice(start, end),
      start,
      covering: usable.filter((range) => range.start <= start && range.end >= end),
    });
  }
  return pieces;
}

function liveRange(): Range | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  return selection.getRangeAt(0);
}

/** The selection's offsets inside `container`, when the selection lies wholly inside it. */
export function selectionWithin(container: HTMLElement): TextRange | null {
  const range = liveRange();
  if (!range || !container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return null;
  }
  const before = document.createRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { start, end: start + range.toString().length };
}

/** Ids of the `[data-line]` elements whose text the selection overlaps. */
export function selectedLineIds(container: HTMLElement): string[] {
  const range = liveRange();
  if (!range || !container.contains(range.commonAncestorContainer)) return [];
  const ids: string[] = [];
  for (const element of container.querySelectorAll<HTMLElement>("[data-line]")) {
    const overlap = document.createRange();
    overlap.selectNodeContents(element);
    if (range.compareBoundaryPoints(Range.START_TO_START, overlap) > 0) {
      overlap.setStart(range.startContainer, range.startOffset);
    }
    if (range.compareBoundaryPoints(Range.END_TO_END, overlap) < 0) {
      overlap.setEnd(range.endContainer, range.endOffset);
    }
    if (!overlap.collapsed && overlap.toString().trim() !== "" && element.dataset.line) {
      ids.push(element.dataset.line);
    }
  }
  return ids;
}
