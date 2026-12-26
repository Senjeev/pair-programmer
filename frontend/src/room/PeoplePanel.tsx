import React from "react";
import { Avatar, TypingDots } from "../ui/Avatar";
import { Icon } from "../ui/icons";
import { Person } from "./people";

interface PeopleListProps {
  people: Person[];
  seats: number;
  /** Last line each person changed, as far as this page has seen. */
  lines: Record<string, number>;
  onInvite: () => void;
  onSeats: () => void;
}

const describe = (p: Person, line?: number) => {
  if (p.me) return "you";
  if (!p.here) return "left";
  if (p.typing) return "typing";
  return line ? `last changed line ${line}` : "here";
};

export const PeopleList: React.FC<PeopleListProps> = ({ people, seats, lines, onInvite, onSeats }) => {
  const taken = people.filter((p) => p.here).length;
  const open = Math.max(0, seats - taken);
  return (
    <>
      <h2>People <small>{taken} of {seats} seats taken</small></h2>
      <ul className="plist">
        {people.map((p) => (
          <li key={p.name} className={`pc${p.colour}`}>
            <Avatar name={p.name} colour={p.colour} away={!p.here} />
            <span className={`pname${p.here ? "" : " off-n"}`}>{p.name}<span className="sm">{describe(p, lines[p.name])}</span></span>
            {p.typing && <TypingDots />}
          </li>
        ))}
        {open > 0 && (
          <li>
            <span className="av open"><Icon name="plus" size={14} /></span>
            <span className="off-n">{open} open {open > 1 ? "seats" : "seat"}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onInvite}>Invite</button>
          </li>
        )}
      </ul>
      {seats < 10 && <button type="button" className="btn btn-secondary btn-sm btn-block" onClick={onSeats}>Add seats</button>}
    </>
  );
};
