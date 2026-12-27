import * as Y from "yjs";
import { Origin, SharedText } from "./sharedText";
import { MAX_TEXT } from "./textLimit";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const bytes = (text: string) => new Uint8Array(Buffer.from(text, "base64"));

/** Stands in for the server: one document, everyone else gets each change. */
class Server {
  doc = new Y.Doc();
  pages: { page: SharedText; name: string; online: boolean; waiting: (() => void)[] }[] = [];
  received = 0;
  constructor(public id = "doc1", text = "") {
    this.doc.getText("code").insert(0, text);
  }
  get text() { return this.doc.getText("code").toString(); }
  get state() { return b64(Y.encodeStateAsUpdate(this.doc)); }
  join(name: string) {
    const page = new SharedText();
    const entry = { page, name, online: true, waiting: [] as (() => void)[] };
    this.pages.push(entry);
    page.onSend = (update) => {
      if (!entry.online) return;
      entry.waiting.push(() => {
        this.received++;
        Y.applyUpdate(this.doc, bytes(update));
        this.pages.forEach((p) => { if (p !== entry && p.online) p.page.receive(update, name); });
      });
    };
    page.sync(this.id, this.state, false);
    return entry;
  }
  deliver() {
    this.pages.forEach((p) => p.waiting.splice(0).forEach((go) => go()));
  }
}
const put = (page: SharedText, start: number, text: string, end = start) => page.change([{ start, end, text }]);
const type = (page: SharedText, start: number, text: string) => text.split("").forEach((c, i) => put(page, start + i, c));

test("two people typing at the same time keep all letters", () => {
  const server = new Server("doc1", "maya:\narjun:");
  const maya = server.join("Maya"), arjun = server.join("Arjun");
  for (let i = 0; i < 40; i++) {
    put(maya.page, maya.page.value.indexOf("\n"), "m");
    put(arjun.page, arjun.page.length, "a");
    if (i % 3 === 0) server.deliver();
  }
  server.deliver();
  expect(server.text).toBe(`maya:${"m".repeat(40)}\narjun:${"a".repeat(40)}`);
  expect(maya.page.value).toBe(server.text);
  expect(arjun.page.value).toBe(server.text);
});

test("listeners can follow every change, whoever made it", () => {
  const server = new Server("doc1", "one\ntwo\nthree");
  const people = ["Maya", "Arjun", "Lena"].map((n) => server.join(n));
  // What an editor would show. My own changes are in there before.
  const shown = people.map((p) => p.page.value);
  people.forEach((p, i) => p.page.listen((changes, origin) => {
    if (origin === "me") return;
    [...changes].reverse().forEach((c) => { shown[i] = shown[i].slice(0, c.start) + c.text + shown[i].slice(c.end); });
  }));
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 1500; round++) {
    const i = random(3), { page } = people[i];
    const what = random(12);
    if (what === 0) page.undo();
    else if (what === 1) page.redo();
    else if (what === 2 && page.length > 10) {
      const changes = [{ start: 1, end: 2, text: "ab" }, { start: 5, end: 5, text: "\n" }, { start: 8, end: 10, text: "" }];
      [...changes].reverse().forEach((c) => { shown[i] = shown[i].slice(0, c.start) + c.text + shown[i].slice(c.end); });
      page.change(changes);
    } else {
      const start = random(page.length + 1), end = Math.min(page.length, start + random(3));
      const text = ["x", "é", "\n", "hello", ""][random(5)];
      shown[i] = shown[i].slice(0, start) + text + shown[i].slice(end);
      put(page, start, text, end);
    }
    if (random(4) === 0) server.deliver();
    expect(shown[i]).toBe(page.value);
  }
  server.deliver();
  people.forEach((p, i) => {
    expect(p.page.value).toBe(server.text);
    expect(shown[i]).toBe(server.text);
  });
});

describe("undo", () => {
  test("takes back only my own words, one at a time", () => {
    const server = new Server("doc1", "a\nb");
    const maya = server.join("Maya").page, arjun = server.join("Arjun").page;
    type(maya, 1, " my words");
    server.deliver();
    type(arjun, arjun.length, " his words");
    server.deliver();
    maya.undo();
    expect(maya.value).toBe("a my\nb his words");
    maya.undo();
    expect(maya.value).toBe("a\nb his words");
    maya.undo();
    expect(maya.value).toBe("a\nb his words");
    expect(maya.canUndo()).toBe(false);
    maya.redo();
    maya.redo();
    server.deliver();
    expect(arjun.value).toBe("a my words\nb his words");
  });

  test("a paste, a line end and deletions are steps of their own", () => {
    const page = new SharedText();
    put(page, 0, "pasted text");
    type(page, 11, "ab");
    put(page, 13, "\n");
    put(page, 13, "", 14);
    put(page, 12, "", 13);
    const seen: string[] = [];
    while (page.canUndo()) { page.undo(); seen.push(page.value); }
    expect(seen).toEqual(["pasted textab\n", "pasted textab", "pasted text", ""]);
  });

  test("a phone keyboard that replaces the word with each letter makes one step", () => {
    const page = new SharedText();
    put(page, 0, "h");
    put(page, 0, "he", 1);
    put(page, 0, "hey", 2);
    page.undo();
    expect(page.value).toBe("");
  });
});

describe("the limit", () => {
  test("a change that is too long changes and sends nothing", () => {
    const page = new SharedText();
    page.onSend = jest.fn();
    expect(put(page, 0, "x".repeat(MAX_TEXT + 1))).toBe(false);
    expect(page.value).toBe("");
    expect(page.onSend).not.toHaveBeenCalled();
    expect(put(page, 0, "x".repeat(MAX_TEXT))).toBe(true);
    expect(put(page, 5, "yy", 6)).toBe(false);
    expect(put(page, 5, "y", 6)).toBe(true);
  });

  test("undo cannot go past it either", () => {
    const server = new Server();
    const maya = server.join("Maya").page, arjun = server.join("Arjun").page;
    put(maya, 0, "m".repeat(100));
    put(maya, 0, "", 100);
    server.deliver();
    put(arjun, 0, "a".repeat(MAX_TEXT));
    server.deliver();
    maya.onTooLong = jest.fn();
    maya.undo();
    expect(maya.onTooLong).toHaveBeenCalledTimes(1);
    server.deliver();
    expect(server.text).toBe("a".repeat(MAX_TEXT));
    expect(maya.value).toBe(server.text);
    put(arjun, 0, "", 1000);
    server.deliver();
    maya.undo();
    server.deliver();
    expect(server.text.length).toBe(MAX_TEXT - 900);
    expect(maya.value).toBe(server.text);
  });
});

describe("the server's text", () => {
  test("after a dropped connection both sides get what they miss", () => {
    const server = new Server("doc1", "start");
    const maya = server.join("Maya"), arjun = server.join("Arjun");
    maya.online = false;
    put(maya.page, 0, "mine ");
    put(arjun.page, 5, " his");
    server.deliver();
    maya.online = true;
    maya.page.sync(server.id, server.state, false);
    server.deliver();
    expect(server.text).toBe("mine start his");
    expect(maya.page.value).toBe(server.text);
    expect(arjun.page.value).toBe(server.text);
  });

  test("a deletion that got lost is sent again, and nothing if nothing is missing", () => {
    const server = new Server("doc1", "start");
    const maya = server.join("Maya");
    maya.page.sync(server.id, server.state, false);
    server.deliver();
    expect(server.received).toBe(0);
    maya.online = false;
    put(maya.page, 0, "", 2);
    maya.online = true;
    maya.page.sync(server.id, server.state, false);
    server.deliver();
    expect(server.text).toBe("art");
  });

  test("typed and deleted again while the connection was down: later changes still arrive", () => {
    const server = new Server("doc1", "start");
    const maya = server.join("Maya");
    maya.online = false;
    put(maya.page, 0, "x");
    put(maya.page, 0, "", 1);
    maya.online = true;
    maya.page.sync(server.id, server.state, false);
    put(maya.page, 0, "re");
    server.deliver();
    expect(server.text).toBe("restart");
  });

  test("another document, as after a server restart: the text is there once", () => {
    const maya = new Server("doc1", "hello").join("Maya").page;
    const heard: [any, Origin][] = [];
    maya.listen((changes, origin) => heard.push([changes, origin]));
    const again = new Server("doc2", "hello you");
    maya.sync(again.id, again.state, false);
    expect(maya.value).toBe("hello you");
    expect(heard).toEqual([[[{ start: 5, end: 5, text: " you" }], null]]);
    expect(maya.canUndo()).toBe(false);
  });

  test("a refused change is dropped and said, a fresh start without loss is not", () => {
    const full = new Server("doc1", "a".repeat(MAX_TEXT - 1));
    const maya = full.join("Maya").page;
    maya.onTooLong = jest.fn();
    put(maya, 0, "m");
    full.doc.getText("code").insert(0, "b"); // someone else was quicker
    maya.sync("doc1", full.state, true);
    expect(maya.value).toBe(full.text);
    expect(maya.onTooLong).toHaveBeenCalledTimes(1);
    maya.sync("doc2", new Server("doc2", full.text).state, true);
    expect(maya.onTooLong).toHaveBeenCalledTimes(1);
  });
});
