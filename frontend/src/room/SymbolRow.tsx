import React from "react";

const SYMBOLS = ["Tab", "(", ")", ":", '"', "[", "]", "=", "_", "{", "}", "#"];

/** Symbols that phone keyboards hide. Pressing one must not close the keyboard. */
export const SymbolRow: React.FC<{ onType: (text: string) => void; onDone: () => void }> = ({ onType, onDone }) => (
  <div className="keys" role="toolbar" aria-label="Symbols" onMouseDown={(e) => e.preventDefault()}>
    {SYMBOLS.map((s) => (
      <button key={s} type="button" className={s === "Tab" ? "word" : undefined} onClick={() => onType(s === "Tab" ? "  " : s)}>{s}</button>
    ))}
    <button type="button" className="done" onClick={onDone}>Done</button>
  </div>
);
