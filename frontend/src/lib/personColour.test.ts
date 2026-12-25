import { personColours } from "./personColour";

const names = ["Maya", "Arjun", "Lena", "Tomas", "Al", "senjeev", "Senjeev", "Ünal", "李", "😀"];

test("ten people get ten different colours from 1 to 10", () => {
  const colours = Object.values(personColours(names));
  expect(colours.slice().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("the order of the list does not matter, so every screen agrees", () => {
  expect(personColours(names.slice().reverse())).toEqual(personColours(names));
});

test("copes with odd names and too many people", () => {
  expect(personColours(["constructor", "__proto__"]).constructor).toBeGreaterThan(0);
  const many = personColours(names.concat(["eleventh"]));
  expect(Math.max(...Object.values(many))).toBeLessThanOrEqual(10);
});
