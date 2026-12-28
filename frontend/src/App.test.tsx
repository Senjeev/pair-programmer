import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { store } from "./store/store";
import { resetAll } from "./store/editorSlice";

// The room needs a real browser. These tests stop at its door.
// It is a file of its own, which can fail to load.
let mockGone = false;
let mockTries = 0;
jest.mock("./room/Workspace", () => ({
  __esModule: true,
  get Workspace() {
    mockTries++;
    if (mockGone) throw new Error("no such file");
    return () => <p>inside the room</p>;
  },
}));

const KEY = "Vq3xT8_secret-key";
const LINK = `https://example.test/rooms/abc123#key=${KEY}`;
const fetchMock = jest.fn();
const answer = (status: number, body: object = {}) => ({ ok: status < 300, status, json: async () => body });

const open = (path: string) => {
  window.history.replaceState(null, "", path);
  return render(<App />);
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  window.scrollTo = jest.fn() as any;
  fetchMock.mockReset();
  (window as any).fetch = fetchMock;
  mockGone = false;
  mockTries = 0;
});
afterEach(() => {
  cleanup();
  act(() => { store.dispatch(resetAll()); });
});

// These two come first: once the room's file is there, it stays.
test("the room's file is gone: says so and keeps the address", async () => {
  mockGone = true;
  fetchMock.mockResolvedValue(answer(200, { roomId: "abc123", key: KEY }));
  open("/start");
  type("Your name", "Maya");
  press("Create room");
  await screen.findByText("The room couldn’t be opened");
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
  expect(window.location.pathname + window.location.hash).toBe(`/rooms/abc123#key=${KEY}`);
  expect(document.title).not.toContain(KEY);
});

test("the room's file is fetched early, but not for the landing page, and tried again", async () => {
  mockGone = true;
  open("/");
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(mockTries).toBe(0);
  cleanup();

  fetchMock.mockResolvedValue(answer(200, { roomId: "abc123", key: KEY }));
  open("/start");
  await waitFor(() => expect(mockTries).toBe(1));
  mockGone = false;
  type("Your name", "Maya");
  press("Create room");
  await screen.findByText("inside the room");
});

test("creating a room asks for name and seats once and opens it", async () => {
  fetchMock.mockResolvedValue(answer(200, { roomId: "abc123", key: KEY }));
  open("/start");
  type("Your name", "  Maya ");
  fireEvent.click(screen.getByLabelText("4 seats"));
  press("Create room");
  await screen.findByText("inside the room");
  expect(fetchMock.mock.calls[0][0]).toMatch(/\/rooms\?username=Maya&limit=4$/);
  expect(window.location.pathname + window.location.hash).toBe(`/rooms/abc123#key=${KEY}`);
});

test("a short name is explained next to the field and nothing is sent", () => {
  open("/start");
  type("Your name", "Ma");
  press("Create room");
  expect(screen.getByText("Use at least 3 characters.")).toBeInTheDocument();
  expect(screen.getByLabelText("Your name")).toHaveFocus();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a failed create keeps what was typed", async () => {
  fetchMock.mockRejectedValue(new Error("offline"));
  open("/start");
  type("Your name", "Maya");
  press("Create room");
  await screen.findByText("The room wasn’t created.");
  expect(screen.getByLabelText("Your name")).toHaveValue("Maya");
});

test("too many new rooms: says so instead of blaming the connection", async () => {
  fetchMock.mockResolvedValueOnce(answer(429)).mockResolvedValueOnce(answer(200, { roomId: "abc123", key: KEY }));
  open("/start");
  type("Your name", "Maya");
  press("Create room");
  await screen.findByText("Too many new rooms.");
  expect(screen.queryByText(/Check your connection/)).toBeNull();
  expect(screen.getByLabelText("Your name")).toHaveValue("Maya");
  press("Create room");
  await screen.findByText("inside the room");
});

test("a name has at most 50 characters", () => {
  open("/start");
  expect(screen.getByLabelText("Your name")).toHaveAttribute("maxlength", "50");
});

test("joining sends the key in a header, never in an address", async () => {
  fetchMock.mockResolvedValue(answer(200, { limit: 3 }));
  open("/start?mode=join");
  type("Invite link", LINK);
  type("Your name", "Arjun");
  press("Join room");
  await screen.findByText("inside the room");
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).not.toContain(KEY);
  expect(options.headers).toEqual({ "X-Room-Key": KEY });
  expect(window.location.search).toBe("");
  expect(document.title).not.toContain(KEY);
  expect(store.getState().editor.roomLimit).toBe(3);
});

test("join: something that is not a link is not sent", () => {
  open("/start?mode=join");
  type("Invite link", "abc#key=1");
  type("Your name", "Arjun");
  press("Join room");
  expect(screen.getByText("That doesn’t look like an invite link.")).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  [409, /Someone with this name is in the room/],
  [403, /This room is full/],
  [500, /We couldn’t reach the room/],
])("invite link: after a %i you can change the name and try again", async (status, message) => {
  fetchMock.mockResolvedValueOnce(answer(status)).mockResolvedValueOnce(answer(200, { limit: 2 }));
  open(`/rooms/abc123#key=${KEY}`);
  type("Your name", "Al");
  press("Join room");
  await screen.findByText(message);
  expect(screen.getByLabelText("Your name")).toHaveValue("Al");
  expect(window.location.hash).toBe(`#key=${KEY}`);
  type("Your name", "Arjun");
  press("Join room");
  await screen.findByText("inside the room");
});

test("invite link that is refused gets its own page", async () => {
  fetchMock.mockResolvedValue(answer(404));
  open(`/rooms/abc123#key=${KEY}`);
  type("Your name", "Arjun");
  press("Join room");
  await screen.findByText("This invite link isn’t valid");
});

test("an old link with a name joins at once and drops the name from the address", async () => {
  fetchMock.mockResolvedValue(answer(200, { limit: 2 }));
  open("/rooms/abc123?username=Al");
  await screen.findByText("inside the room");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(window.location.pathname + window.location.search).toBe("/rooms/abc123");
});

test("leaving the room's address leaves the room", async () => {
  fetchMock.mockResolvedValue(answer(200, { limit: 2 }));
  open("/rooms/abc123?username=Al");
  await screen.findByText("inside the room");
  act(() => {
    window.history.pushState(null, "", "/start");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await waitFor(() => expect(store.getState().editor.roomId).toBeNull());
});

test("an unknown address says so", () => {
  open("/nothing-here");
  expect(screen.getByText("There’s no page at this address")).toBeInTheDocument();
});
