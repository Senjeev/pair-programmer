import React, { useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import "../styles/entry.css";
import { SiteHeader } from "../ui/SiteHeader";
import { SeatPicker } from "../ui/SeatPicker";
import { Icon } from "../ui/icons";
import { Hint, NameField, NamePreview, Problem, SubmitButton, pointAt } from "../ui/EntryParts";
import { useSubmit } from "../ui/useSubmit";
import { useTitle } from "../ui/hooks";
import { Invite, parseInvite } from "../lib/inviteLink";
import { createRoom, joinRoom } from "../lib/roomApi";
import { useEnterRoom } from "./useEnterRoom";

const NAME_TAKEN = "Someone with this name is in the room right now. Pick another one.";

const checkName = (name: string) => {
  if (!name) return "Enter a name so the others know who you are.";
  return name.length < 3 ? "Use at least 3 characters." : "";
};

const describe = (invite: Invite, pasted: string) => {
  if (invite.key) return <><Icon name="check" size={15} /><span>Room {invite.roomId.slice(0, 8)}, with its key</span></>;
  if (/(^|\/)rooms\//.test(pasted)) return <><Icon name="alert" size={15} /><span>This link has no key. That’s fine for older rooms only.</span></>;
  return <span>That’s a room ID. It works for older rooms only.</span>;
};

export const Start: React.FC = () => {
  const [params] = useSearchParams();
  const joining = params.get("mode") === "join";
  const location = useLocation();
  const enterRoom = useEnterRoom();
  const { busy, slow, setBusy } = useSubmit();

  const [name, setName] = useState<string>(() => location.state?.name ?? "");
  const [seats, setSeats] = useState(2);
  const [link, setLink] = useState("");
  const [nameError, setNameError] = useState("");
  const [linkError, setLinkError] = useState("");
  const [problem, setProblem] = useState<"" | "create" | "limit" | "full" | "server">("");
  const nameRef = useRef<HTMLInputElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);

  useTitle(joining ? "Join a room – Pair Programmer" : "Create a room – Pair Programmer");
  const invite = parseInvite(link);

  const create = async (username: string) => {
    try {
      const room = await createRoom(username, seats);
      if (room === "limit") {
        setProblem("limit");
        return setBusy(false);
      }
      enterRoom({ roomId: room.roomId, key: room.key }, username, seats);
    } catch {
      setProblem("create");
      setBusy(false);
    }
  };

  const join = async (username: string, target: Invite) => {
    const result = await joinRoom(target, username);
    if (result.ok) return enterRoom(target, username, result.limit);
    setBusy(false);
    if (result.reason === "taken") {
      setNameError(NAME_TAKEN);
      pointAt(nameRef.current);
    } else if (result.reason === "invalid") {
      setLinkError("This invite link isn’t valid. Ask for it again.");
      pointAt(linkRef.current);
    } else {
      setProblem(result.reason);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setProblem("");
    const username = name.trim();
    const badName = checkName(username);
    const badLink = !joining || invite ? "" : link.trim() ? "That doesn’t look like an invite link." : "Paste the invite link you were sent.";
    setNameError(badName);
    setLinkError(badLink);
    if (badLink || badName) return pointAt(badLink ? linkRef.current : nameRef.current);
    setBusy(true);
    if (joining) join(username, invite!);
    else create(username);
  };

  const tab = (to: string, current: boolean, label: string) => (
    <Link to={to} replace aria-current={current ? "page" : undefined} onClick={() => { setProblem(""); setNameError(""); setLinkError(""); }}>{label}</Link>
  );

  return (
    <div className="shell">
      <SiteHeader />
      <main className="entry">
        <div className="form-side">
          <div className="form-in">
            <nav className="seg" aria-label="Create or join">
              {tab("/start", !joining, "Create a room")}
              {tab("/start?mode=join", joining, "Join with a link")}
            </nav>
            <h1>{joining ? "Join with a link" : "Create a room"}</h1>
            <form noValidate onSubmit={submit}>
              <div role="alert" className="note-slot">
                {problem === "create" && <Problem title="The room wasn’t created.">Check your connection and try again.</Problem>}
                {problem === "limit" && <Problem title="Too many new rooms.">Many rooms were created from your network in the last hour. Try again later. You can still join rooms.</Problem>}
                {problem === "full" && <Problem title="This room is full.">Someone inside can add a seat. Or wait until someone leaves: their seat is free two minutes later. If you were just here, use the same name.</Problem>}
                {problem === "server" && <Problem title="We couldn’t reach the room.">Check your connection and try again.</Problem>}
              </div>
              {joining && (
                <div className="field">
                  <label htmlFor="link">Invite link</label>
                  <input
                    ref={linkRef}
                    className="input mono"
                    id="link"
                    value={link}
                    placeholder="Paste the link you were sent"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="link-hint"
                    aria-invalid={!!linkError}
                    onChange={(e) => { setLink(e.target.value); setLinkError(""); }}
                  />
                  <Hint id="link-hint" error={linkError}>{invite && describe(invite, link.trim())}</Hint>
                </div>
              )}
              <NameField
                value={name}
                error={nameError}
                inputRef={nameRef}
                onChange={(value) => { setName(value); if (nameError) setNameError(checkName(value.trim())); }}
              />
              {!joining && (
                <div className="field">
                  <span className="legend" id="seats-label">How many people, you included?</span>
                  <SeatPicker value={seats} onChange={setSeats} labelledBy="seats-label" />
                  <p className="hint">You can add seats later, but not take them away.</p>
                </div>
              )}
              <SubmitButton busy={busy} slow={slow} label={joining ? "Join room" : "Create room"} busyLabel={joining ? "Joining room" : "Creating room"} />
            </form>
          </div>
        </div>
        <NamePreview name={name} />
      </main>
    </div>
  );
};
