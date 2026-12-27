import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link, useNavigate } from "react-router-dom";
import "../styles/room.css";
import { RootState } from "../store/store";
import { setCode, setRoomLimit, setUsers } from "../store/editorSlice";
import { ConnectionStatus, useWebSocket } from "../hooks/useWebSocket";
import { saveRoom } from "../lib/roomApi";
import { SharedText } from "../lib/sharedText";
import { MAX_TEXT } from "../lib/textLimit";
import { Avatar } from "../ui/Avatar";
import { Icon, IconName, Mark } from "../ui/icons";
import { useMedia, useTitle } from "../ui/hooks";
import EditorPane, { EditorHandle } from "./EditorPane";
import { PeopleList } from "./PeoplePanel";
import { CopyButton, InviteDialog, LeaveDialog, LinkBox, OptionsDialog, PeopleDialog, SeatsDialog } from "./dialogs";
import { SymbolRow } from "./SymbolRow";
import { toPeople } from "./people";
import { useVisibleHeight } from "./useVisibleHeight";

const STATUS: Record<ConnectionStatus, [string, string]> = {
  connecting: ["Connecting…", ""],
  connected: ["Connected", ""],
  reconnecting: ["Reconnecting…", "warnc"],
  disconnected: ["Disconnected", "badc"],
  invalid: ["Invite link isn’t valid", "badc"],
  full: ["Room is full", "badc"],
};

const ROOM_HOLDS = `A room holds up to ${MAX_TEXT.toLocaleString("en")} characters.`;

type Open = "invite" | "people" | "seats" | "options" | "leave" | null;

export const Workspace: React.FC = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const state = useSelector((s: RootState) => s.editor);
  const { roomKey, users, code } = state;
  // This page is only shown inside a room.
  const roomId = state.roomId!;
  const username = state.username!;
  const seats = state.roomLimit ?? 10;
  const link = { roomId, roomKey };

  const phone = useMedia("(max-width:640px)");
  const narrow = useMedia("(max-width:1000px)");
  const [panelOpen, setPanelOpen] = useState(!narrow);
  const [open, setOpen] = useState<Open>(null);
  const [toast, setToast] = useState<{ text: string; icon: IconName; id: number } | null>(null);
  const [saveText, setSaveText] = useState("Saves every 5 seconds");
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState({ first: 1, last: Infinity });
  const [lines, setLines] = useState<Record<string, number>>({});
  const [last, setLast] = useState<{ name: string; line: number } | null>(null);
  const [dismissedAlone, setDismissedAlone] = useState(false);
  const [entered, setEntered] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const [shared] = useState(() => new SharedText());

  useTitle(`Room ${roomId.slice(0, 8)} – Pair Programmer`);
  useVisibleHeight();
  useEffect(() => setPanelOpen(!narrow), [narrow]);

  const people = useMemo(() => toPeople(users, username), [users, username]);
  const peopleRef = useRef(people);
  peopleRef.current = people;
  const here = people.filter((p) => p.here);
  const find = (name: string) => people.filter((p) => p.name === name)[0];

  const say = useCallback((text: string, icon: IconName = "check") => setToast({ text, icon, id: Date.now() }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const { sendEdit, sendTyping, reconnect, status } = useWebSocket(roomId, username, roomKey, {
    onSync: (doc, update, reset) => shared.sync(doc, update, reset),
    onEdit: (update, sender) => shared.receive(update, sender),
    onUsers: (next, limit) => {
      const before = users.filter((u) => u.online).map((u) => u.username);
      const joined = next.filter((u) => u.online && u.username !== username && before.indexOf(u.username) < 0);
      if (before.length && joined.length) say(`${joined.map((u) => u.username).join(", ")} joined`, "people");
      dispatch(setUsers({ users: next, limit }));
    },
  });
  const online = status === "connected";

  const wasOnline = useRef(false);
  const dropped = useRef(false);
  useEffect(() => {
    if (online) {
      setEntered(true);
      if (dropped.current) say("Back online");
      dropped.current = false;
      wasOnline.current = true;
    } else if (wasOnline.current) {
      dropped.current = true;
    }
  }, [online, say]);

  const tooLong = useCallback(() => say(`Not added. ${ROOM_HOLDS}`, "alert"), [say]);
  shared.onSend = sendEdit;
  shared.onTooLong = tooLong;
  useEffect(() => shared.listen(() => { dispatch(setCode(shared.value)); }), [shared, dispatch]);

  const personOf = (name: string) => peopleRef.current.filter((p) => p.name === name && !p.me)[0] ?? null;
  const handleOthersChange = (name: string, line: number) => {
    if (!personOf(name)) return;
    setLast({ name, line });
    setLines((old) => ({ ...old, [name]: line }));
  };

  const save = async () => {
    if (!online) return;
    const result = await saveRoom(roomId, roomKey, username, code);
    if (result === "saved") {
      setSaveText(`Saved at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
      say("Saved");
    } else {
      say(
        result === "invalid" ? "Not saved. This invite link isn’t valid any more."
          : result === "long" ? `Not saved. ${ROOM_HOLDS}`
          : "Not saved. Check your connection and try again.",
        "alert"
      );
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!e.repeat) saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const close = useCallback(() => setOpen(null), []);
  // No save here: the server saves when we leave, and after a dropped
  // connection our copy may be older than what others have written.
  const leave = () => navigate("/", { replace: true });

  const [statusText, statusClass] = STATUS[status];
  const lastPerson = last && find(last.name);
  const away = last && lastPerson && (last.line < visible.first || last.line > visible.last) ? last : null;
  const alone = online && users.length > 0 && people.length === 1 && !dismissedAlone;
  const typingOnPhone = phone && focused && online;

  const tab = (name: "code" | "people" | "options", icon: IconName, label: string) => {
    const current = name === "code" ? open !== "people" && open !== "options" : open === name;
    return (
      <button type="button" aria-current={current} onClick={() => setOpen(name === "code" ? null : name)}>
        <Icon name={icon} size={22} /><span>{label}</span>
      </button>
    );
  };

  return (
    <div className={`ws${panelOpen ? "" : " closed"}${typingOnPhone ? " typing-on" : ""}`}>
      <header className="bar">
        <h1 className="sr">Room {roomId.slice(0, 8)}</h1>
        <button type="button" className="logo" aria-label="Leave the room" onClick={() => setOpen("leave")}><Mark /></button>
        <span className="rid"><span className="muted">Room</span> <span className="mono">{roomId.slice(0, 8)}</span></span>
        <div className="bar-r">
          <button
            type="button"
            className="faces"
            aria-label={`People: ${here.length} here`}
            aria-expanded={phone ? undefined : panelOpen}
            onClick={() => (phone ? setOpen("people") : setPanelOpen(!panelOpen))}
          >
            <span className="stack">{here.slice(0, phone ? 2 : 4).map((p) => <Avatar key={p.name} name={p.name} colour={p.colour} />)}</span>
            {here.length > (phone ? 2 : 4) && <small>+{here.length - (phone ? 2 : 4)}</small>}
          </button>
          {status !== "invalid" && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen("invite")}><Icon name="link" size={16} />Invite</button>
          )}
          <button type="button" className="btn btn-ghost btn-icon btn-sm more" aria-label="Room options" onClick={() => setOpen("options")}><Icon name="more" /></button>
        </div>
      </header>

      <div role="status">
        {status === "reconnecting" && (
          <div className="banner warn">
            <span className="spin" />
            <span className="grow"><b>Connection lost. Trying again…</b> Editing is paused so nothing you write gets lost.</span>
            <CopyButton text={code} label="Copy code" className="btn-secondary btn-sm" />
          </div>
        )}
        {status === "disconnected" && (
          <div className="banner bad">
            <Icon name="offline" />
            <span className="grow"><b>You’re disconnected.</b> Editing is paused. Copy anything you changed in the last few seconds, then rejoin.</span>
            <CopyButton text={code} label="Copy code" className="btn-secondary btn-sm" />
            <button type="button" className="btn btn-primary btn-sm" onClick={reconnect}>Rejoin room</button>
          </div>
        )}
      </div>

      <div className="mid">
        <main className={`main${online ? "" : " paused"}`}>
          <EditorPane
            ref={editor}
            shared={shared}
            readOnly={!online}
            phone={phone}
            personOf={personOf}
            onOthersChange={handleOthersChange}
            onTooLong={tooLong}
            onTyping={sendTyping}
            onCursor={(line, column) => setCursor({ line, column })}
            onFocusChange={setFocused}
            onVisibleLines={(first, end) => setVisible((v) => (v.first === first && v.last === end ? v : { first, last: end }))}
          />
          {away && lastPerson && (
            <button type="button" className={`follow pc${lastPerson.colour}`} onClick={() => editor.current?.goTo(away.line)}>
              <Avatar name={away.name} colour={lastPerson.colour} /><span className="pname">{away.name}</span> changed line {away.line}
            </button>
          )}
          {alone && (
            <section className="alone">
              <div className="dlg-h">
                <h2>You’re the only one here</h2>
                <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Close" onClick={() => setDismissedAlone(true)}><Icon name="x" size={16} /></button>
              </div>
              <p>Send this link. It’s also your own way back in, so keep a copy.</p>
              <LinkBox {...link} />
            </section>
          )}
          {!entered && status !== "invalid" && status !== "full" && (
            <div className="cover">
              <div className="skel" aria-hidden="true">{[38, 52, 30, 0, 44, 60, 36, 48].map((w, i) => <i key={i} style={{ width: `${w}%`, visibility: w ? undefined : "hidden" }} />)}</div>
              <span className="sr" role="status">Opening the room</span>
            </div>
          )}
          {status === "full" && (
            <div className="cover">
              <div className="cover-b">
                <h2>{entered ? "Someone else has your seat now" : "This room is full"}</h2>
                <p>
                  {entered && "You were away for a while, and the room is full. You can still copy the code you had. "}
                  Someone inside can add a seat. Or wait until someone leaves: their seat is free two minutes later.
                </p>
                <div className="acts">
                  {entered && <CopyButton text={code} label="Copy code" />}
                  <button type="button" className="btn btn-primary" onClick={reconnect}>Try again</button>
                </div>
              </div>
            </div>
          )}
          {status === "invalid" && (
            <div className="cover">
              <div className="cover-b">
                <h2>{entered ? "This invite link isn’t valid any more" : "This invite link isn’t valid"}</h2>
                <p>The room didn’t let you in. {entered && "Copy the code on your screen if you need it, then ask"}{!entered && "Ask"} for the link again.</p>
                <div className="acts">
                  {entered && <CopyButton text={code} label="Copy code" />}
                  <Link className="btn btn-primary" to="/start?mode=join" replace>Paste another link</Link>
                </div>
              </div>
            </div>
          )}
        </main>
        {!phone && (
          <aside className="side" aria-label="People">
            <section><PeopleList people={people} seats={seats} lines={lines} onInvite={() => setOpen("invite")} onSeats={() => setOpen("seats")} /></section>
            <div className="foot">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen("leave")}><Icon name="leave" size={16} />Leave room</button>
            </div>
          </aside>
        )}
      </div>

      {typingOnPhone && <SymbolRow onType={(text) => editor.current?.type(text)} onDone={() => editor.current?.blur()} />}

      <footer className="status">
        <span className={statusClass}>{statusText}</span>
        {last && lastPerson && <span className={`last pc${lastPerson.colour}`}>Last change: <b className="pname">{last.name}</b> line {last.line}</span>}
        <span className="sp" />
        <span>{online ? saveText : status === "connecting" ? "" : "Not saving"}</span>
        {online && <button type="button" className="lnk hide-s" onClick={save}>Save now</button>}
        <span className="hide-s">Line {cursor.line}, column {cursor.column}</span>
        <span className="hide-s">Python</span>
      </footer>
      <nav className="tabbar" aria-label="Room">
        {tab("code", "code", "Code")}{tab("people", "people", "People")}{tab("options", "room", "Room")}
      </nav>

      <div className="toasts" role="status">
        {toast && <div key={toast.id} className="toast"><Icon name={toast.icon} size={16} /><span>{toast.text}</span></div>}
      </div>

      {open === "invite" && <InviteDialog {...link} onClose={close} />}
      {open === "people" && <PeopleDialog people={people} seats={seats} lines={lines} onClose={close} onInvite={() => setOpen("invite")} onSeats={() => setOpen("seats")} />}
      {open === "seats" && seats < 10 && (
        <SeatsDialog
          {...link}
          seats={seats}
          onClose={close}
          onAdded={(n) => { dispatch(setRoomLimit(n)); close(); say(`The room has ${n} seats`); }}
        />
      )}
      {open === "options" && (
        <OptionsDialog
          roomId={roomId}
          seats={seats}
          code={code}
          online={online}
          onClose={close}
          onInvite={() => setOpen("invite")}
          onSave={() => { close(); save(); }}
          onSeats={() => setOpen("seats")}
          onLeave={() => setOpen("leave")}
        />
      )}
      {open === "leave" && <LeaveDialog {...link} lost={!online && entered} refused={status === "invalid"} code={code} onClose={close} onLeave={leave} />}
    </div>
  );
};
