import { applyRemoteChange, findChange } from "./applyRemoteChange";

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

// Positions are plain offsets here. Real cursor behaviour is checked in a browser.
const fakeEditor = (initial: string, eol = "\n") => {
  let value = initial;
  const pushEditOperations = jest.fn((_before: any, edits: any[]) => {
    const { range, text } = edits[0];
    value = value.slice(0, range.startLineNumber) + text.replace(/\r?\n/g, eol) + value.slice(range.endLineNumber);
  });
  const model = {
    getValue: () => value,
    getEOL: () => eol,
    getPositionAt: (o: number) => ({ lineNumber: o, column: 1 }),
    pushStackElement: jest.fn(),
    pushEditOperations,
  };
  return { editor: { getModel: () => model, getSelections: () => null }, pushEditOperations };
};

describe("applyRemoteChange", () => {
  test("edits only what changed and says which lines", () => {
    const { editor, pushEditOperations } = fakeEditor("a = 1\nb = 2\n");
    expect(applyRemoteChange(editor, "a = 1\nb = 20\n")).toEqual({ text: "a = 1\nb = 20\n", lines: [2, 2] });
    expect(pushEditOperations).toHaveBeenCalledTimes(1);
    expect(pushEditOperations.mock.calls[0][1][0].text).toBe("0");
  });

  test("does nothing when the text is the same", () => {
    const { editor, pushEditOperations } = fakeEditor("a\n");
    expect(applyRemoteChange(editor, "a\n")).toEqual({ text: "a\n", lines: null });
    expect(pushEditOperations).not.toHaveBeenCalled();
  });

  test("line endings alone are not a change", () => {
    const { editor, pushEditOperations } = fakeEditor("a\nb\n");
    expect(applyRemoteChange(editor, "a\r\nb\r\n")).toEqual({ text: "a\nb\n", lines: null });
    expect(pushEditOperations).not.toHaveBeenCalled();

    const windows = fakeEditor("a\r\nb", "\r\n");
    expect(applyRemoteChange(windows.editor, "a\nbc")).toEqual({ text: "a\r\nbc", lines: [2, 2] });
    expect(windows.pushEditOperations.mock.calls[0][1][0].text).toBe("c");
  });

  test("no editor yet", () => {
    expect(applyRemoteChange(null, "a")).toBeNull();
    expect(applyRemoteChange({ getModel: () => null }, "a")).toBeNull();
  });
});
