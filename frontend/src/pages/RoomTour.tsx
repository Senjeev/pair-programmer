import React, { useRef, useState } from "react";
import { Avatar, TypingDots } from "../ui/Avatar";
import { LineMark, MiniEditor } from "../ui/MiniEditor";
import { FULL } from "./TwoScreenDemo";

const arjun = (tag = false): LineMark => ({ who: "Arjun", colour: 2, tag });
const CHANGED: LineMark[] = [null, null, null, null, arjun(), arjun(true), null, null, null, null, { who: "Lena", colour: 5, tag: true }];

const PEOPLE = [
  { name: "Maya", colour: 1, note: "you" },
  { name: "Arjun", colour: 2, note: "typing" },
  { name: "Lena", colour: 5, note: "here" },
  { name: "Tomas", colour: 4, note: "left", away: true },
];

const TABS: { title: string; text: string; view: React.ReactNode }[] = [
  {
    title: "Who changed what",
    text: "Lines light up in the colour of the person who just edited them, with their name.",
    view: <MiniEditor value={`${FULL}\n\n\nprint(median([3, 1, 2]))\n`} marks={CHANGED} />,
  },
  {
    title: "Who’s here",
    text: "Everyone in the room, and who’s typing right now.",
    view: (
      <ul className="plist">
        {PEOPLE.map((p) => (
          <li key={p.name} className={`pc${p.colour}`}>
            <Avatar name={p.name} colour={p.colour} away={p.away} />{p.name}
            <small>{p.note === "typing" && <TypingDots />}{p.note}</small>
          </li>
        ))}
      </ul>
    ),
  },
  {
    title: "Python suggestions",
    text: "Start a word and finish it with Tab: keywords, built-ins and common modules.",
    view: (
      <MiniEditor value={'names = ["Maya", "Arjun"]\n\nfor name in names:\n  pri'} caret={{ line: 4, column: 6, colour: 1 }}>
        <div className="sug" style={{ top: "calc(16px + var(--lh) * 4)", left: "calc(var(--gut) + 2ch - 12px)" }}>
          <div><span><b>pri</b>nt</span><kbd>Tab</kbd></div>
        </div>
      </MiniEditor>
    ),
  },
  {
    title: "Saving you don’t think about",
    text: "The room saves every few seconds while you’re connected, and again when you leave.",
    view: (
      <div className="saveviz">
        <div className="ticks" aria-hidden="true">{Array.from({ length: 21 }, (_, i) => <i key={i} />)}</div>
        <strong>Saved every 5 seconds</strong>
        <p>Come back with the same link and it’s all there.</p>
      </div>
    ),
  },
];

export const RoomTour: React.FC = () => {
  const [shown, setShown] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (shown + step + TABS.length) % TABS.length;
    setShown(next);
    buttons.current[next]?.focus();
  };

  return (
    <section className="wrap room" id="room">
      <div>
        <h2>What you’ll find in the room</h2>
        <div className="tabs" role="tablist" aria-label="What’s in the room" aria-orientation="vertical" onKeyDown={move}>
          {TABS.map((t, i) => (
            <button
              key={t.title}
              ref={(el) => { buttons.current[i] = el; }}
              type="button"
              className="tab"
              role="tab"
              id={`tour-${i}`}
              aria-selected={i === shown}
              aria-controls="tour-view"
              tabIndex={i === shown ? 0 : -1}
              onClick={() => setShown(i)}
            >
              <b>{t.title}</b><span>{t.text}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="stage" id="tour-view" role="tabpanel" aria-labelledby={`tour-${shown}`}>
        <div key={shown}>{TABS[shown].view}</div>
      </div>
    </section>
  );
};
