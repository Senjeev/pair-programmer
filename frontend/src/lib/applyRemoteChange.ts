import { changedLines } from "./changedLines";

export interface TextChange {
  start: number;
  end: number;
  text: string;
}

const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** The one stretch of `before` to replace so that it becomes `after`. */
export function findChange(before: string, after: string): TextChange | null {
  if (before === after) return null;

  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before.charCodeAt(start) === after.charCodeAt(start)) start++;

  let end = before.length;
  let afterEnd = after.length;
  while (end > start && afterEnd > start && before.charCodeAt(end - 1) === after.charCodeAt(afterEnd - 1)) {
    end--;
    afterEnd--;
  }

  // An emoji is two units. Take all of it when only one half differs.
  if (start > 0 && (isLowSurrogate(before.charCodeAt(start)) || isLowSurrogate(after.charCodeAt(start)))) start--;
  if (isLowSurrogate(before.charCodeAt(end)) || isLowSurrogate(after.charCodeAt(afterEnd))) {
    end++;
    afterEnd++;
  }

  return { start, end, text: after.slice(start, afterEnd) };
}

/** The first and the last line that changed. The changes count in the text before them. */
export function linesOf(after: string, changes: TextChange[]): [number, number] {
  const last = changes[changes.length - 1];
  const moved = changes.slice(0, -1).reduce((n, c) => n + c.text.length - (c.end - c.start), 0);
  return [
    changedLines(after, changes[0].start, changes[0].text)[0],
    changedLines(after, last.start + moved, last.text)[1],
  ];
}

/**
 * Puts changes into the editor without replacing the whole text, so the cursor
 * and selection stay on the same code. They count in the text before them.
 */
export function applyChanges(editor: any, changes: TextChange[]) {
  const model = editor.getModel();
  const edits = changes.map((change) => {
    const from = model.getPositionAt(change.start);
    const to = model.getPositionAt(change.end);
    return {
      range: {
        startLineNumber: from.lineNumber,
        startColumn: from.column,
        endLineNumber: to.lineNumber,
        endColumn: to.column,
      },
      text: change.text,
      forceMoveMarkers: true,
    };
  });
  // Text typed exactly at your cursor would drag it along, so it is put back.
  // Whole lines put in above you do push you down.
  const [{ range: at, text }] = edits;
  const wholeLines = at.startColumn === 1 && text[text.length - 1] === "\n";
  const insertsOnly = changes.length === 1 && changes[0].start === changes[0].end && !wholeLines;
  const before: any[] = editor.getSelections() ?? [];
  const isAtInsert = (s: any) =>
    insertsOnly &&
    s.startLineNumber === at.startLineNumber && s.startColumn === at.startColumn &&
    s.endLineNumber === at.startLineNumber && s.endColumn === at.startColumn;

  // On the model, because editor.executeEdits does nothing while the editor is
  // read-only, and it is until the first text has arrived. Not an undo step.
  model.applyEdits(edits);
  if (before.some(isAtInsert)) {
    const after = editor.getSelections();
    editor.setSelections(before.map((s, i) => (isAtInsert(s) ? s : after[i] ?? s)));
  }
}
