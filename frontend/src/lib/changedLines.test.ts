import { changedLines } from "./changedLines";
import { findChange } from "./applyRemoteChange";

const lines = (before: string, after: string) => {
  const c = findChange(before, after)!;
  return changedLines(after, c.start, c.text);
};

test.each([
  ["a\nb\nc", "a\nbX\nc", [2, 2]],
  ["a\nb", "new\na\nb", [1, 1]],
  ["a\nb", "a\nnew\nb", [2, 2]],
  ["a", "a\nb\nc", [2, 3]],
  ["a\n", "a\nb", [2, 2]],
  ["a\nb\nc", "a\nc", [2, 2]],
  ["a", "", [1, 1]],
  ["", "a\nb", [1, 2]],
  ["ab", "a\nb", [1, 2]],
])("%j to %j", (before, after, expected) => {
  expect(lines(before, after)).toEqual(expected);
});
