import { align, words } from "./align";

export type DiffPiece = { kind: "same" | "added" | "removed"; text: string };

/**
 * Shows how `revised` rewords `original`, word by word. The pieces spell out
 * `revised` with each dropped or replaced word of `original` placed as a
 * "removed" piece where it stood. Case and punctuation do not count as changes.
 */
export function wordDiff(original: string, revised: string): DiffPiece[] {
  const from = words(original);
  const to = words(revised);
  const pieces: DiffPiece[] = [];
  const push = (kind: DiffPiece["kind"], text: string) => {
    if (!text) return;
    const last = pieces.at(-1);
    if (last?.kind === kind) last.text += text;
    else pieces.push({ kind, text });
  };
  const endsInSpace = () => /\s$/.test(pieces.at(-1)?.text ?? " ");

  let cursor = 0;
  let spaceOwed = false;
  for (const pair of align(
    from.map((word) => word.key),
    to.map((word) => word.key),
  )) {
    const old = pair.a === null ? undefined : from[pair.a];
    const word = pair.b === null ? undefined : to[pair.b];
    if (word) {
      const gap = revised.slice(cursor, word.start);
      push("same", gap || (spaceOwed ? " " : ""));
      spaceOwed = false;
    }
    if (old && old.key !== word?.key) {
      if (!endsInSpace()) push("same", " ");
      push("removed", original.slice(old.start, old.end));
      if (word) push("same", " ");
      else spaceOwed = true;
    }
    if (word) {
      push(old?.key === word.key ? "same" : "added", revised.slice(word.start, word.end));
      cursor = word.end;
    }
  }
  push("same", revised.slice(cursor));
  return pieces;
}
