import { act, renderHook } from "@testing-library/react";
import { RETRY_DELAYS, useWebSocket } from "./useWebSocket";

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  sent: any[] = [];
  onopen?: () => void;
  onmessage?: (e: any) => void;
  onclose?: (e: any) => void;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  message(data: object) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  fail(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}
const SYNC = { type: "SYNC", doc: "d", sync: 1, reset: false, update: "AAA=" };
const last = () => FakeSocket.all[FakeSocket.all.length - 1];

beforeEach(() => {
  jest.useFakeTimers();
  FakeSocket.all = [];
  (window as any).WebSocket = FakeSocket;
});
afterEach(() => jest.useRealTimers());

const open = (handlers = {}) => {
  const view = renderHook(() => useWebSocket("room", "Maya", "secret", handlers));
  act(() => {
    last().onopen?.();
    last().message(SYNC);
  });
  return view;
};

test("sends the key first and never in the address", () => {
  const { result } = open();
  expect(last().sent[0]).toEqual({ type: "JOIN", key: "secret" });
  expect(last().url).not.toContain("secret");
  expect(result.current.status).toBe("connected");
});

test("is connected only once the text is here", () => {
  const onSync = jest.fn(), onEdit = jest.fn(), onUsers = jest.fn();
  const { result } = renderHook(() => useWebSocket("room", "Maya", "secret", { onSync, onEdit, onUsers }));
  expect(last().url).toContain("sync=1");
  act(() => {
    last().message({ type: "USER_UPDATE", users: [], limit: 3 });
    last().message({ type: "EDIT", update: "early", sender: "Arjun" });
    result.current.sendEdit("early");
  });
  expect(result.current.status).toBe("connecting");
  expect(onUsers).toHaveBeenCalledTimes(1);
  expect(onEdit).not.toHaveBeenCalled();
  expect(last().sent).toEqual([]);
  act(() => last().message(SYNC));
  expect(result.current.status).toBe("connected");
  expect(onSync).toHaveBeenCalledWith("d", "AAA=", false);
});

test("passes on who sent a change", () => {
  const onEdit = jest.fn();
  open({ onEdit });
  act(() => last().message({ type: "EDIT", update: "abc", sender: "Arjun" }));
  expect(onEdit).toHaveBeenCalledWith("abc", "Arjun");
});

test("numbers its changes with the last text it got", () => {
  const { result } = open();
  act(() => result.current.sendEdit("a"));
  act(() => last().message({ ...SYNC, sync: 2, reset: true }));
  act(() => result.current.sendEdit("b"));
  expect(last().sent.slice(1)).toEqual([{ type: "EDIT", sync: 1, update: "a" }, { type: "EDIT", sync: 2, update: "b" }]);
  act(() => result.current.reconnect());
  act(() => result.current.sendEdit("too early"));
  expect(last().sent).toEqual([]);
});

test("comes back by itself after a dropped connection, with the key", () => {
  const { result } = open();
  act(() => last().fail());
  expect(result.current.status).toBe("reconnecting");
  act(() => { jest.advanceTimersByTime(2000); });
  expect(FakeSocket.all).toHaveLength(2);
  act(() => {
    last().onopen?.();
    last().message(SYNC);
  });
  expect(last().sent[0]).toEqual({ type: "JOIN", key: "secret" });
  expect(result.current.status).toBe("connected");
});

test("gives up after a while, and tries again when asked", () => {
  const { result } = open();
  for (let i = 0; i <= RETRY_DELAYS.length; i++) {
    act(() => last().fail());
    act(() => { jest.advanceTimersByTime(30000); });
  }
  expect(result.current.status).toBe("disconnected");
  const count = FakeSocket.all.length;
  act(() => { jest.advanceTimersByTime(600000); });
  expect(FakeSocket.all).toHaveLength(count);
  act(() => result.current.reconnect());
  expect(FakeSocket.all).toHaveLength(count + 1);
  expect(result.current.status).toBe("reconnecting");
});

test("does not retry a refused link, or after leaving", () => {
  const { result, unmount } = open();
  act(() => last().fail(4404));
  act(() => { jest.advanceTimersByTime(600000); });
  expect(result.current.status).toBe("invalid");
  expect(FakeSocket.all).toHaveLength(1);

  act(() => result.current.reconnect());
  const socket = last();
  unmount();
  socket.fail();
  jest.advanceTimersByTime(600000);
  expect(FakeSocket.all).toHaveLength(2);
});

test("an old socket cannot disturb the new one", () => {
  const { result } = open();
  const old = last();
  act(() => result.current.reconnect());
  act(() => last().message(SYNC));
  act(() => old.fail());
  expect(result.current.status).toBe("connected");
});

test("says goodbye after the last edit when leaving", () => {
  const { result, unmount } = open();
  act(() => result.current.sendEdit("last words"));
  unmount();
  expect(last().sent.slice(-2)).toEqual([{ type: "EDIT", sync: 1, update: "last words" }, { type: "LEAVE" }]);
  expect(last().readyState).toBe(3);
});

test("says goodbye when the page is closed, and returns if the page does", () => {
  const { result, unmount } = open();
  const socket = last();
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  expect(socket.sent[socket.sent.length - 1]).toEqual({ type: "LEAVE" });
  act(() => socket.fail(1000)); // the server ends the connection
  act(() => { jest.advanceTimersByTime(2000); });
  expect(FakeSocket.all).toHaveLength(2);
  expect(result.current.status).toBe("reconnecting");

  unmount();
  const count = last().sent.length;
  window.dispatchEvent(new Event("pagehide"));
  expect(last().sent).toHaveLength(count);
});

test("leaving before the connection is open sends nothing", () => {
  const { unmount } = renderHook(() => useWebSocket("room", "Maya", "secret"));
  last().readyState = 0;
  unmount();
  expect(last().sent).toEqual([]);
});

test.each([[4403, "full"], [4404, "invalid"]])("believes a refusal at once, without the close (%i)", (code, status) => {
  const { result } = open();
  expect(last().url).toContain("?refusals=1");
  const socket = last();
  act(() => socket.message({ type: "REFUSED", code }));
  expect(result.current.status).toBe(status);
  expect(socket.readyState).toBe(3);
  act(() => socket.fail()); // much later, as a plain break
  act(() => { jest.advanceTimersByTime(600000); });
  expect(result.current.status).toBe(status);
  expect(FakeSocket.all).toHaveLength(1);
  act(() => result.current.reconnect());
  expect(FakeSocket.all).toHaveLength(2);
});

test("a full room is not tried again by itself, but can be", () => {
  const { result } = open();
  act(() => last().fail(4403));
  act(() => { jest.advanceTimersByTime(600000); });
  expect(result.current.status).toBe("full");
  expect(FakeSocket.all).toHaveLength(1);
  act(() => result.current.reconnect());
  expect(FakeSocket.all).toHaveLength(2);
  expect(result.current.status).toBe("reconnecting");
});

test("passes on the people and the number of seats", () => {
  const onUsers = jest.fn();
  open({ onUsers });
  act(() => last().message({ type: "USER_UPDATE", users: [{ username: "Maya" }], limit: 4 }));
  expect(onUsers).toHaveBeenLastCalledWith([{ username: "Maya" }], 4);
});
