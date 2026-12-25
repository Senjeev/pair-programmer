import {
  INVALID_LINK,
  buildInvitePath,
  joinErrorMessage,
  parseInvite,
  roomKeyHeader,
} from "./inviteLink";

const SITE = "https://example.com";

test("a built link reads back to the same room and key", () => {
  const path = buildInvitePath("0a1b2c3d4e5f6a7b", "Ab_-9");
  expect(path).toBe("/rooms/0a1b2c3d4e5f6a7b#key=Ab_-9");
  expect(parseInvite(SITE + path)).toEqual({ roomId: "0a1b2c3d4e5f6a7b", key: "Ab_-9" });
  expect(parseInvite(path)).toEqual({ roomId: "0a1b2c3d4e5f6a7b", key: "Ab_-9" });
});

test("an old ID with a space is encoded and decoded", () => {
  const path = buildInvitePath("John Doe-room-ABC123", null);
  expect(path).toBe("/rooms/John%20Doe-room-ABC123");
  expect(parseInvite(SITE + path)).toEqual({ roomId: "John Doe-room-ABC123", key: null });
});

test("a bare ID still works, with or without surrounding spaces", () => {
  expect(parseInvite("John Doe-room-ABC123")).toEqual({ roomId: "John Doe-room-ABC123", key: null });
  expect(parseInvite("  abc  ")).toEqual({ roomId: "abc", key: null });
  expect(parseInvite(`  ${SITE}/rooms/abc#key=k1 \n`)).toEqual({ roomId: "abc", key: "k1" });
});

test("a link with a username or a trailing full stop", () => {
  expect(parseInvite(`${SITE}/rooms/abc?username=ben#key=k1`)).toEqual({ roomId: "abc", key: "k1" });
  expect(parseInvite(`${SITE}/rooms/abc#key=k1.`)).toEqual({ roomId: "abc", key: "k1" });
});

test("no key when it is empty or in the query", () => {
  expect(parseInvite(`${SITE}/rooms/abc#key=`)).toEqual({ roomId: "abc", key: null });
  expect(parseInvite(`${SITE}/rooms/abc?key=k1`)).toEqual({ roomId: "abc", key: null });
});

test("unreadable text gives nothing", () => {
  expect(parseInvite(`${SITE}/rooms/%E0%A4%A#key=k1`)).toBeNull();
  expect(parseInvite("")).toBeNull();
  expect(parseInvite("   ")).toBeNull();
});

test("the key header is sent only when there is a key", () => {
  expect(roomKeyHeader("k1")).toEqual({ "X-Room-Key": "k1" });
  expect(roomKeyHeader(null)).toEqual({});
});

test("a message for each join status", () => {
  expect(joinErrorMessage(404)).toBe(INVALID_LINK);
  expect(joinErrorMessage(403)).toBe("Room is full");
  expect(joinErrorMessage(409)).toBe("User with this name already exists");
  expect(joinErrorMessage(500)).toBe("Server error");
});

test("text pasted along with the link is not taken as part of the key", () => {
  for (const extra of [")", ">", ",", "…", " (see you)"]) {
    expect(parseInvite(`${SITE}/rooms/abc#key=k1${extra}`)).toEqual({ roomId: "abc", key: "k1" });
  }
});

test("part of a link never puts its key into the room ID", () => {
  expect(parseInvite("rooms/abc#key=k1")).toEqual({ roomId: "abc", key: "k1" });
  expect(parseInvite("abc#key=k1")).toBeNull();
});
