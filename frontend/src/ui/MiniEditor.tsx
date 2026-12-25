import React, { useLayoutEffect, useRef } from "react";
import { findChange } from "../lib/applyRemoteChange";
import { changedLines } from "../lib/changedLines";

/** Who changed a line in a sample, and whether their name shows on it. */
export type LineMark = { who: string; colour: number; tag?: boolean } | null;

const KEYWORDS = /^(def|class|if|elif|else|for|while|try|except|finally|import|from|as|return|yield|with|lambda|break|continue|pass|raise|in|not|and|or|is|None|True|False)$/;
const TOKEN = /("""[\s\S]*?(?:"""|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(#[^\n]*)|\b(\d[\d_.]*)\b|([A-Za-z_]\w*)/g;

/** Small Python colouring for samples. The room uses Monaco. */
function paint(source: string): React.ReactNode[][] {
  const lines: React.ReactNode[][] = [[]];
  let key = 0;
  const add = (text: string, className?: string) =>
    text.split("\n").forEach((part, i) => {
      if (i) lines.push([]);
      if (part) lines[lines.length - 1].push(className ? <span key={key++} className={className}>{part}</span> : part);
    });
  let from = 0;
  let previous = "";
  const re = new RegExp(TOKEN.source, "g");
  for (let m = re.exec(source); m; m = re.exec(source)) {
    add(source.slice(from, m.index));
    from = re.lastIndex;
    if (m[1]) add(m[1], "s");
    else if (m[2]) add(m[2], "o");
    else if (m[3]) add(m[3], "m");
    else {
      add(m[4], KEYWORDS.test(m[4]) ? "k" : /^(def|class)$/.test(previous) ? "f" : undefined);
      previous = m[4];
    }
  }
  add(source.slice(from));
  return lines;
}

/** Moves the marks along with the text and marks the lines that changed. */
export function markChange(before: string, after: string, marks: LineMark[], who: { who: string; colour: number }): LineMark[] {
  const change = findChange(before, after);
  if (!change) return marks;
  const [first, last] = changedLines(after, change.start, change.text);
  const added = after.split("\n").length - before.split("\n").length;
  const kept = before.split("\n").map((_, i): LineMark => (marks[i] ? { ...marks[i]!, tag: false } : null));
  const result = kept
    .slice(0, first - 1)
    .concat(Array.from({ length: last - first + 1 }, (_, i): LineMark => ({ ...who, tag: i === last - first })))
    .concat(kept.slice(Math.max(first - 1, last - added)));
  return result.slice(0, after.split("\n").length);
}

interface MiniEditorProps {
  value: string;
  marks?: LineMark[];
  /** Whose screen this is. Their own changes are not marked. */
  me?: string;
  colour?: number;
  label?: string;
  onChange?: (value: string) => void;
  onFocus?: () => void;
  /** Shows a caret at the end of the text, or at this line and column. */
  caret?: { line: number; column: number; colour: number } | null;
  children?: React.ReactNode;
}

export const MiniEditor: React.FC<MiniEditorProps> = ({ value, marks = [], me, colour, label, onChange, onFocus, caret, children }) => {
  const area = useRef<HTMLTextAreaElement>(null);
  const shown = useRef(value);

  // Someone else's change must not move this caret, here just as in the room.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el || el.value === value) {
      shown.current = value;
      return;
    }
    const change = findChange(shown.current, value);
    const move = (at: number) =>
      !change || at <= change.start ? at : Math.max(change.start, at + value.length - shown.current.length);
    const [start, end] = [move(el.selectionStart), move(el.selectionEnd)];
    el.value = value;
    el.setSelectionRange(start, end);
    shown.current = value;
  }, [value]);

  return (
    <div className={`ed${colour ? ` pc${colour}` : ""}`}>
      <div className="ed-in">
        <div aria-hidden={onChange ? true : undefined}>
          {paint(value).map((nodes, i) => {
            const mark = marks[i];
            const show = mark && mark.who !== me;
            return (
              <div key={i} className={`ln${show ? ` mk pc${mark!.colour}` : ""}`}>
                <span className="n" aria-hidden="true">{i + 1}</span>
                <span className="c">{nodes.length ? nodes : " "}</span>
                {show && mark!.tag && <span className="tag">{mark!.who}</span>}
              </div>
            );
          })}
        </div>
        {onChange && (
          <textarea
            ref={area}
            defaultValue={value}
            aria-label={label}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            wrap="off"
            onFocus={onFocus}
            onChange={(e) => {
              shown.current = e.target.value;
              onChange(e.target.value);
            }}
          />
        )}
        {caret && (
          <i
            className={`car pc${caret.colour}`}
            style={{ top: `calc(12px + var(--lh) * ${caret.line - 1})`, left: `calc(var(--gut) + ${caret.column - 1}ch)` }}
          />
        )}
        {children}
      </div>
    </div>
  );
};
