import { applyChanges, findChange, linesOf } from "./applyRemoteChange";

const patch = (before: string, after: string) => {
  const c = findChange(before, after);
  return c ? before.slice(0, c.start) + c.text + before.slice(c.end) : before;
};

describe("findChange", () => {
  test("no change", () => {
    expect(findChange("a = 1\n", "a = 1\n")).toBeNull();
  });

  test("touches only the edited part", () => {
    expect(findChange("a = 1\nb = 2\n", "a = 1\nb = 20\n")).toEqual({ start: 11, end: 11, text: "0" });
    expect(findChange("a = 1\nb = 2\n", "new\na = 1\nb = 2\n")).toEqual({ start: 0, end: 0, text: "new\n" });
    expect(findChange("one two three", "one three")).toEqual({ start: 5, end: 9, text: "" });
  });

  test.each([
    ["aaa", "aa"],
    ["aa", "aaaa"],
    ["", "x"],
    ["x", ""],
    ["abc", "xyz"],
    ["abab", "ab"],
  ])("turns %j into %j", (before, after) => {
    expect(patch(before, after)).toBe(after);
  });

  test("never cuts an emoji in half", () => {
    // These pairs share their first, then their second, half.
    expect(findChange("a😀b", "a😁b")).toEqual({ start: 1, end: 3, text: "😁" });
    const sameEnd = ["a\u{1F600}b", "a\u{1FA00}b"];
    expect(findChange(sameEnd[0], sameEnd[1])).toEqual({ start: 1, end: 3, text: "\u{1FA00}" });
    expect(patch("😀", "😀😀")).toBe("😀😀");
  });
});

test("says which lines changed", () => {
  expect(linesOf("a = 1\nb = 20\n", [{ start: 11, end: 11, text: "0" }])).toEqual([2, 2]);
  // Before: "a\nb\nc\nd". Two places at once.
  expect(linesOf("aa\nb\nc\ndd", [{ start: 1, end: 1, text: "a" }, { start: 7, end: 7, text: "d" }])).toEqual([1, 4]);
  expect(linesOf("x\ny\na\nbb", [{ start: 0, end: 0, text: "x\ny\n" }, { start: 3, end: 3, text: "b" }])).toEqual([1, 4]);
});

// Positions are plain offsets here. Real cursor behaviour is checked in a browser.
test("changes several places at once and puts back a cursor that sat at the insert", () => {
  const applyEdits = jest.fn();
  const place = (n: number) => ({ startLineNumber: n, startColumn: 2, endLineNumber: n, endColumn: 2 });
  let selections = [place(5), place(9)];
  const editor = {
    getModel: () => ({ getPositionAt: (o: number) => ({ lineNumber: o, column: 2 }), applyEdits }),
    getSelections: () => selections,
    setSelections: jest.fn(),
  };
  applyEdits.mockImplementation(() => { selections = [place(6), place(10)]; });
  applyChanges(editor, [{ start: 5, end: 5, text: "x" }]);
  expect(editor.setSelections).toHaveBeenCalledWith([place(5), place(10)]);

  applyChanges(editor, [{ start: 1, end: 2, text: "" }, { start: 4, end: 4, text: "y" }]);
  expect(applyEdits.mock.calls[1][0].map((e: any) => [e.range.startLineNumber, e.range.endLineNumber, e.text])).toEqual([[1, 2, ""], [4, 4, "y"]]);
  expect(editor.setSelections).toHaveBeenCalledTimes(1);
});
