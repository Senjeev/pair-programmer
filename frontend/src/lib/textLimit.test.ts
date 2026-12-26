import { MAX_TEXT, isTooLong, textLength } from "./textLimit";

const x = (n: number) => "x".repeat(n);

test("a line end is one character on every computer", () => {
  expect(textLength("a\nb")).toBe(3);
  expect(textLength("a\r\nb\r\n")).toBe(4);
});

test("up to the limit is fine, one more is not", () => {
  expect(isTooLong(x(MAX_TEXT), "")).toBe(false);
  expect(isTooLong(x(MAX_TEXT + 1), x(MAX_TEXT))).toBe(true);
  expect(isTooLong("x\r\n".repeat(MAX_TEXT / 2), "")).toBe(false);
});

test("a room that is longer already can only shrink", () => {
  expect(isTooLong(x(150001), x(150000))).toBe(true);
  expect(isTooLong(x(150000), x(150000))).toBe(false);
  expect(isTooLong(x(120000), x(150000))).toBe(false);
});
