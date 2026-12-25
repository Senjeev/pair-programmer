import { toPeople } from "./people";

const user = (username: string, online = true, typing = false) => ({ username, online, typing });

test("you first, then who is here, then who left", () => {
  const people = toPeople([user("Lena", false), user("Arjun", true, true), user("Maya", true, true)], "Maya");
  expect(people.map((p) => p.name)).toEqual(["Maya", "Arjun", "Lena"]);
  expect(people.map((p) => p.typing)).toEqual([false, true, false]);
  expect(new Set(people.map((p) => p.colour)).size).toBe(3);
});

test("before the first list there is only you", () => {
  expect(toPeople([], "Maya")).toMatchObject([{ name: "Maya", me: true, here: true }]);
});

test("nobody is listed twice", () => {
  expect(toPeople([user("Maya"), user("Arjun"), user("Arjun")], "Maya")).toHaveLength(2);
});
