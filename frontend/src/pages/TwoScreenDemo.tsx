import React, { useCallback, useEffect, useRef, useState } from "react";
import { Avatar, TypingDots } from "../ui/Avatar";
import { Icon } from "../ui/icons";
import { LineMark, MiniEditor, markChange } from "../ui/MiniEditor";

type Name = "Maya" | "Arjun";
const COLOUR: Record<Name, number> = { Maya: 1, Arjun: 2 };
const OTHER: Record<Name, Name> = { Maya: "Arjun", Arjun: "Maya" };

const START = 'def median(values):\n  """Middle value of a list."""\n';
const SCRIPT: [Name, string][] = [
  ["Maya", "  items = sorted(values)\n  middle = len(items) // 2\n"],
  ["Arjun", "  if len(items) % 2:\n    return items[middle]\n"],
  ["Maya", "  return (items[middle - 1]\n          + items[middle]) / 2"],
];
export const FULL = START + SCRIPT.map((s) => s[1]).join("");

interface Demo {
  text: Record<Name, string>;
  marks: LineMark[];
}

const mark = (who: Name, tag = false): LineMark => ({ who, colour: COLOUR[who], tag });
const EMPTY: Demo = { text: { Maya: START, Arjun: START }, marks: [] };
const FINISHED: Demo = {
  text: { Maya: FULL, Arjun: FULL },
  marks: [null, null, mark("Maya"), mark("Maya"), mark("Arjun"), mark("Arjun", true), mark("Maya"), mark("Maya", true)],
};

const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Two screens writing one file. It runs in the page alone, without a room or a server. */
export const TwoScreenDemo: React.FC = () => {
  const [demo, setDemo] = useState<Demo>(EMPTY);
  const [typing, setTyping] = useState<Name | null>(null);
  const [playing, setPlaying] = useState(false);
  const timers = useRef<number[]>([]);

  const later = useCallback((ms: number, run: () => void) => {
    timers.current.push(window.setTimeout(run, ms));
  }, []);
  const stop = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    setPlaying(false);
    setTyping(null);
  }, []);

  /** Shows a change on the writer's screen now and on the other one a moment later. */
  const write = useCallback((who: Name, text: string) => {
    setDemo((d) => ({ marks: markChange(d.text[who], text, d.marks, { who, colour: COLOUR[who] }), text: { ...d.text, [who]: text } }));
    later(80, () => setDemo((d) => ({ ...d, text: { ...d.text, [OTHER[who]]: text } })));
  }, [later]);

  const play = useCallback(() => {
    stop();
    if (reducedMotion()) return setDemo(FINISHED);
    setDemo(EMPTY);
    setPlaying(true);
    let at = 700;
    let text = START;
    SCRIPT.forEach(([who, words]) => {
      later(at, () => setTyping(who));
      Array.from(words).forEach((letter) => {
        text += letter;
        const next = text;
        later(at, () => write(who, next));
        at += letter === "\n" ? 220 : 30 + Math.random() * 38;
      });
      later(at, () => setTyping(null));
      at += 650;
    });
    later(at, () => setPlaying(false));
  }, [later, stop, write]);

  useEffect(() => {
    play();
    return stop;
  }, [play, stop]);

  const screen = (name: Name) => {
    const text = demo.text[name];
    const rows = text.split("\n");
    return (
      <figure className={`screen pc${COLOUR[name]}`}>
        <figcaption>
          <Avatar name={name} colour={COLOUR[name]} />{name}’s screen
          {typing === name && <span className="who"><TypingDots /> typing</span>}
        </figcaption>
        <MiniEditor
          value={text}
          marks={demo.marks}
          me={name}
          colour={COLOUR[name]}
          label={`${name}’s screen. Type here`}
          caret={playing && typing === name ? { line: rows.length, column: rows[rows.length - 1].length + 1, colour: COLOUR[name] } : null}
          onFocus={() => {
            if (!playing) return;
            stop();
            // Both screens show the same text from here on.
            setDemo((d) => {
              const longest = d.text.Maya.length > d.text.Arjun.length ? d.text.Maya : d.text.Arjun;
              return { ...d, text: { Maya: longest, Arjun: longest } };
            });
          }}
          onChange={(next) => {
            timers.current.splice(0).forEach((t) => window.clearTimeout(t));
            setTyping(name);
            write(name, next);
            later(900, () => setTyping(null));
          }}
        />
      </figure>
    );
  };

  return (
    <>
      <div className="duo">{screen("Maya")}{screen("Arjun")}</div>
      <div className="duo-foot">
        <p>Try it: type in either screen and watch the other one.</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={play}><Icon name="replay" size={16} />Replay</button>
      </div>
    </>
  );
};
