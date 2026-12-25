import { markChange } from "./MiniEditor";

const maya = { who: "Maya", colour: 1 };
const names = (marks: any[]) => marks.map((m) => (m ? m.who + (m.tag ? "*" : "") : "-"));

test("only new lines are marked, and marks move with the text", () => {
  const first = markChange("a\nb", "a\nb\nc", [], maya);
  expect(names(first)).toEqual(["-", "-", "Maya*"]);
  const second = markChange("a\nb\nc", "new\na\nb\nc", first, { who: "Arjun", colour: 2 });
  expect(names(second)).toEqual(["Arjun*", "-", "-", "Maya"]);
  expect(names(markChange("new\na\nb\nc", "new\nc", second, maya))).toEqual(["Arjun", "Maya*"]);
});
