import { MAX_TEXT, isTooLong } from "./textLimit";

test("up to the limit is fine, one more is not", () => {
  expect(isTooLong(MAX_TEXT, 0)).toBe(false);
  expect(isTooLong(MAX_TEXT + 1, MAX_TEXT)).toBe(true);
});

test("a room that is longer already can only shrink", () => {
  expect(isTooLong(150001, 150000)).toBe(true);
  expect(isTooLong(150000, 150000)).toBe(false);
  expect(isTooLong(120000, 150000)).toBe(false);
});
