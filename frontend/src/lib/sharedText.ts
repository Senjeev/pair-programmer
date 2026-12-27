import * as Y from "yjs";
import { TextChange, findChange } from "./applyRemoteChange";
import { isTooLong } from "./textLimit";

/** Who made a change: "me", "undo" for my own undo and redo, or someone else. Null: the room's text arrived. */
export type Origin = "me" | "undo" | { sender: string } | null;
/** Changes count in the text before them, from front to back. */
export type Listener = (changes: TextChange[], origin: Origin) => void;

const NAME = "code"; // of the text inside the document; the server uses the same
const ME = {};

const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  bytes.forEach((b) => { text += String.fromCharCode(b); });
  return btoa(text);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function toChanges(delta: { retain?: number; delete?: number; insert?: any }[]): TextChange[] {
  const changes: TextChange[] = [];
  let at = 0;
  delta.forEach((part) => {
    if (part.retain) {
      at += part.retain;
      return;
    }
    let change = changes[changes.length - 1];
    if (!change || change.end !== at) {
      change = { start: at, end: at, text: "" };
      changes.push(change);
    }
    if (part.delete) {
      at += part.delete;
      change.end = at;
    } else {
      change.text += part.insert;
    }
  });
  return changes;
}

/**
 * The room's text, which everyone can change at the same time (Yjs). Only
 * changes travel, and they give the same text in whatever order they arrive.
 */
export class SharedText {
  /** Sends a change to the server. */
  onSend: (update: string) => void = () => {};
  /** A change was taken back because the room is full. */
  onTooLong: () => void = () => {};

  private id: string | null = null;
  private doc!: Y.Doc;
  private text!: Y.Text;
  private history!: Y.UndoManager;
  private listeners: Listener[] = [];
  private held: Uint8Array[] | null = null;
  /** Where my last change ended, to tell typing on from starting anew. */
  private last: { start: number; end: number; space: boolean; typing: boolean } | null = null;

  constructor() {
    this.open();
  }

  private open(state?: Uint8Array) {
    this.history?.destroy();
    this.doc?.destroy();
    this.doc = new Y.Doc();
    this.text = this.doc.getText(NAME);
    if (state) Y.applyUpdate(this.doc, state);
    // The steps are set in change(). By time alone, a paste and the words after
    // it would be one step.
    this.history = new Y.UndoManager(this.text, { trackedOrigins: new Set([ME]), captureTimeout: Number.MAX_VALUE });
    this.last = null;
    this.text.observe((event, { origin }) => {
      const by: Origin = origin === ME ? "me" : origin === this.history ? "undo" : origin;
      if (by !== "me") this.last = null;
      this.tell(toChanges(event.delta), by);
    });
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== ME && origin !== this.history) return;
      if (this.held) this.held.push(update);
      else this.onSend(toBase64(update));
    });
  }

  get value(): string {
    return this.text.toString();
  }

  get length(): number {
    return this.text.length;
  }

  /** Returns a function that ends it. */
  listen(listener: Listener): () => void {
    this.listeners.push(listener);
    return () => { this.listeners = this.listeners.filter((l) => l !== listener); };
  }

  private tell(changes: TextChange[], origin: Origin) {
    this.listeners.forEach((l) => l(changes, origin));
  }

  /** The server's whole text: on entering, after a dropped connection, or because it refused a change. */
  sync(id: string, update: string, reset: boolean) {
    const theirs = fromBase64(update);
    if (id === this.id && !reset) {
      const known = Y.encodeStateVectorFromUpdate(theirs);
      Y.applyUpdate(this.doc, theirs, null);
      if (this.isMissing(theirs, known)) this.onSend(toBase64(Y.encodeStateAsUpdate(this.doc, known)));
      return;
    }
    // Another document, for example after a server restart. Bringing the own
    // copy along would put the whole text in twice.
    const before = this.value;
    this.id = id;
    this.open(theirs);
    const change = findChange(before, this.value);
    this.tell(change ? [change] : [], null);
    // Something of mine is gone. In practice: someone else filled the room first.
    if (reset && change) this.onTooLong();
  }

  /** Whether the server lacks something typed just before the connection dropped. */
  private isMissing(theirs: Uint8Array, known: Uint8Array): boolean {
    const has = Y.decodeStateVector(known);
    let missing = false;
    Y.decodeStateVector(Y.encodeStateVector(this.doc)).forEach((clock, person) => {
      if (clock > (has.get(person) ?? 0)) missing = true;
    });
    if (missing) return true;
    const doc = new Y.Doc(); // only deletions can be left, and those show in the text
    Y.applyUpdate(doc, theirs);
    return doc.getText(NAME).toString() !== this.value;
  }

  /** A change made by someone else. */
  receive(update: string, sender: string) {
    Y.applyUpdate(this.doc, fromBase64(update), { sender });
  }

  /** A change of my own. False if the text would get too long: then nothing has changed. */
  change(changes: TextChange[]): boolean {
    const longer = changes.reduce((n, c) => n + c.text.length - (c.end - c.start), 0);
    if (isTooLong(this.length + longer, this.length)) return false;
    if (!this.continues(changes)) this.history.stopCapturing();
    this.doc.transact(() => {
      // From the back, so that the places further up stay right.
      [...changes].sort((a, b) => b.start - a.start).forEach((c) => {
        if (c.end > c.start) this.text.delete(c.start, c.end - c.start);
        if (c.text) this.text.insert(c.start, c.text);
      });
    }, ME);
    return true;
  }

  /** Whether this belongs to the same undo step as my last change: a word, or a run of deletions. */
  private continues(changes: TextChange[]): boolean {
    const last = this.last;
    const [c] = changes;
    if (changes.length !== 1 || c.text.includes("\n")) {
      this.last = null;
      return false;
    }
    const space = /\s$/.test(c.text);
    this.last = { start: c.start, end: c.start + c.text.length, space, typing: c.text.length === 1 };
    if (!last) return false;
    const deletedBefore = last.start === last.end;
    if (!c.text) return deletedBefore && (c.end === last.start || c.start === last.start);
    if (deletedBefore || !last.typing) return false; // typing after a paste starts anew
    // Phone keyboards replace the word so far with each letter.
    const sameWord = c.start === last.start && c.end === last.end;
    const goesOn = sameWord || (c.start === last.end && c.end === last.end && (last.space || !space));
    this.last.typing = goesOn || c.text.length === 1;
    return goesOn;
  }

  canUndo() { return this.history.canUndo(); }
  canRedo() { return this.history.canRedo(); }
  undo() { this.travel(() => this.history.undo(), () => this.history.redo()); }
  redo() { this.travel(() => this.history.redo(), () => this.history.undo()); }

  private travel(go: () => void, back: () => void) {
    const before = this.length;
    // Held back until it is sure to stay, because the server refuses text that is too long.
    this.held = [];
    go();
    const tooLong = isTooLong(this.length, before);
    if (tooLong) back();
    const updates = this.held;
    this.held = null;
    if (updates.length) this.onSend(toBase64(Y.mergeUpdates(updates)));
    if (tooLong) this.onTooLong();
  }
}
