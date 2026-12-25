/** There are ten colours because a room has at most ten seats. */
const COLOURS = 10;

const hash = (name: string) => {
  let h = 7;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
};

/**
 * Gives everyone in a room their own colour, 1 to 10. It depends only on the
 * names, so every screen picks the same colours without asking the server.
 */
export function personColours(names: string[]): Record<string, number> {
  const order = Array.from(new Set(names)).sort((a, b) => hash(a) - hash(b) || (a < b ? -1 : 1));
  const taken = new Set<number>();
  const result: Record<string, number> = Object.create(null);
  for (const name of order) {
    let colour = hash(name) % COLOURS;
    for (let i = 0; i < COLOURS && taken.has(colour); i++) colour = (colour + 1) % COLOURS;
    taken.add(colour);
    result[name] = colour + 1;
  }
  return result;
}
