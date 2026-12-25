import { User } from "../types";
import { personColours } from "../lib/personColour";

export interface Person {
  name: string;
  colour: number;
  me: boolean;
  here: boolean;
  typing: boolean;
}

export function toPeople(users: User[], me: string): Person[] {
  // Someone who reconnects can be listed twice until their old connection ends.
  const unique = users.filter((u, i) => users.findIndex((x) => x.username === u.username) === i);
  const names = unique.map((u) => u.username);
  // Until the first list arrives, there is only you.
  const colours = personColours(names.indexOf(me) < 0 ? names.concat(me) : names);
  const list = unique.map((u) => ({
    name: u.username,
    colour: colours[u.username],
    me: u.username === me,
    here: !!u.online,
    typing: !!u.online && !!u.typing && u.username !== me,
  }));
  if (names.indexOf(me) < 0) list.unshift({ name: me, colour: colours[me], me: true, here: true, typing: false });
  return list.sort((a, b) => Number(b.me) - Number(a.me) || Number(b.here) - Number(a.here));
}
