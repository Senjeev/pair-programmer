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

export interface AppliedChange {
  /** The editor's text afterwards. */
  text: string;
  /** First and last line that changed, or null if nothing did. */
  lines: [number, number] | null;
}

/**
 * Puts someone else's change into the editor without replacing the whole text,
 * so the cursor and selection stay on the same code.
 * Returns null if there is no editor to change.
 */
export function applyRemoteChange(editor: any, code: string): AppliedChange | null {
  const model = editor?.getModel?.();
  if (!model) return null;

  // The editor keeps one kind of line ending. Compare in that kind.
  const next = code.replace(/\r\n|\r|\n/g, model.getEOL());
  const change = findChange(model.getValue(), next);
  if (!change) return { text: model.getValue(), lines: null };

  const from = model.getPositionAt(change.start);
  const to = model.getPositionAt(change.end);
  // Text typed exactly at your cursor would drag it along, so it is put back.
  // Whole lines put in above you do push you down.
  const wholeLines = from.column === 1 && change.text[change.text.length - 1] === "\n";
  const insertsOnly = change.start === change.end && !wholeLines;
  const before: any[] = editor.getSelections() ?? [];
  const isAtInsert = (s: any) =>
    insertsOnly &&
    s.startLineNumber === from.lineNumber && s.startColumn === from.column &&
    s.endLineNumber === from.lineNumber && s.endColumn === from.column;

  // On the model, because editor.executeEdits does nothing while the editor is
  // read-only, and it is until the first text has arrived.
  model.pushStackElement();
  model.pushEditOperations(
    [],
    [
      {
        range: {
          startLineNumber: from.lineNumber,
          startColumn: from.column,
          endLineNumber: to.lineNumber,
          endColumn: to.column,
        },
        text: change.text,
        forceMoveMarkers: true,
      },
    ],
    () => null
  );
  model.pushStackElement();
  if (before.some(isAtInsert)) {
    const after = editor.getSelections();
    editor.setSelections(before.map((s, i) => (isAtInsert(s) ? s : after[i] ?? s)));
  }
  return { text: model.getValue(), lines: changedLines(next, change.start, change.text) };
}
