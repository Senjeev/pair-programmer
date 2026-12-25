/** First and last line (from 1) that a change touched, counted in the new text. */
export function changedLines(after: string, start: number, inserted: string): [number, number] {
  const line = (offset: number) => after.slice(0, offset).split("\n").length;
  const first = line(start);
  if (!inserted) return [first, first];
  const last = first + inserted.split("\n").length - 1;
  const end = start + inserted.length;
  const startsLine = start === 0 || after[start - 1] === "\n";

  // Whole lines pushed in from the front: the line after them did not change.
  if (last > first && startsLine && inserted[inserted.length - 1] === "\n") return [first, last - 1];
  // A new line opened at the end of another: that other line did not change.
  if (last > first && !startsLine && inserted[0] === "\n" && (end === after.length || after[end] === "\n")) return [first + 1, last];
  return [first, last];
}
