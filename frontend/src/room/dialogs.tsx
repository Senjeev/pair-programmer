import React, { useState } from "react";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/icons";
import { SeatPicker } from "../ui/SeatPicker";
import { useCopy } from "../ui/hooks";
import { useTheme } from "../ui/theme";
import { setSeats } from "../lib/roomApi";
import { buildInvitePath } from "../lib/inviteLink";
import { PeopleList } from "./PeoplePanel";
import { Person } from "./people";

export interface RoomLink {
  roomId: string;
  roomKey: string | null;
}

export const fullLink = ({ roomId, roomKey }: RoomLink) => window.location.origin + buildInvitePath(roomId, roomKey);

export const CopyButton: React.FC<{ text: string; label: string; icon?: "copy" | "link"; className?: string }> = ({ text, label, icon = "copy", className = "btn-secondary" }) => {
  const [state, copy] = useCopy();
  return (
    <button type="button" className={`btn ${className}`} onClick={() => copy(text)}>
      <Icon name={state === "copied" ? "check" : state === "failed" ? "alert" : icon} size={16} />
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Couldn’t copy" : label}</span>
    </button>
  );
};

/** Shows only the start of the key, so it cannot be read off a shared screen. Copy gives the whole link. */
export const LinkBox: React.FC<RoomLink> = (link) => (
  <div className="linkbox">
    <code>
      {window.location.host}/rooms/{link.roomId}
      {link.roomKey && `#key=${link.roomKey.slice(0, 4)}…`}
    </code>
    <CopyButton text={fullLink(link)} label="Copy" className="btn-primary btn-sm" />
  </div>
);

export const InviteDialog: React.FC<RoomLink & { onClose: () => void }> = ({ onClose, ...link }) => (
  <Dialog title="Invite someone" onClose={onClose}>
    <p>Anyone with this link can open the room and edit.</p>
    <div className="dlg-gap"><LinkBox {...link} /></div>
    <p className="hint">Keep a copy for yourself. It’s the only way back in.</p>
  </Dialog>
);

export const SeatsDialog: React.FC<RoomLink & { seats: number; onClose: () => void; onAdded: (seats: number) => void }> = ({ roomId, roomKey, seats, onClose, onAdded }) => {
  const [value, setValue] = useState(seats + 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const problem = await setSeats(roomId, roomKey, value);
    setBusy(false);
    if (problem) setError(problem);
    else onAdded(value);
  };
  return (
    <Dialog title="Add seats" onClose={onClose}>
      <p id="seats-note">The room has {seats}. Seats can be added, not taken away.</p>
      <SeatPicker value={value} min={seats + 1} onChange={(n) => { setValue(n); setError(""); }} labelledBy="seats-note" />
      <p className="hint err" role="alert">{error && <><Icon name="alert" size={15} /><span>{error}</span></>}</p>
      <div className="acts">
        <button type="button" className="btn btn-primary" aria-disabled={busy} onClick={submit}>{busy && <span className="spin" />}Set to {value} seats</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
};

export const LeaveDialog: React.FC<RoomLink & { lost: boolean; refused: boolean; code: string; onClose: () => void; onLeave: () => void }> = ({ lost, refused, code, onClose, onLeave, ...link }) => {
  // Without a key the ID is enough to come back, and a refused link is no use.
  const warn = !!link.roomKey && !refused;
  return (
    <Dialog question title={lost ? "Leave while disconnected?" : "Leave this room?"} onClose={onClose}>
      {lost ? (
        <>
          <p>
            Changes since the connection dropped weren’t saved. Copy your code
            {warn ? ", and the invite link if you want to come back." : " if you need it."}
          </p>
          <div className="acts">
            <CopyButton text={code} label="Copy code" />
            {warn && <CopyButton text={fullLink(link)} label="Copy invite link" icon="link" />}
          </div>
        </>
      ) : warn ? (
        <>
          <p>The invite link is the only way back in. Copy it first if you might return.</p>
          <div className="dlg-gap"><LinkBox {...link} /></div>
        </>
      ) : (
        <p>Your code is saved. You can come back with the room ID, {link.roomId}.</p>
      )}
      <div className="acts dlg-end">
        <button type="button" className="btn btn-secondary" data-safe onClick={onClose}>Stay</button>
        <button type="button" className="btn btn-danger" onClick={onLeave}>Leave room</button>
      </div>
    </Dialog>
  );
};

export const PeopleDialog: React.FC<{ people: Person[]; seats: number; lines: Record<string, number>; onClose: () => void; onInvite: () => void; onSeats: () => void }> = ({ onClose, ...rest }) => (
  <Dialog title="In this room" onClose={onClose}>
    <div className="sheet"><PeopleList {...rest} /></div>
  </Dialog>
);

interface OptionsDialogProps {
  roomId: string;
  seats: number;
  code: string;
  online: boolean;
  onClose: () => void;
  onInvite: () => void;
  onSave: () => void;
  onSeats: () => void;
  onLeave: () => void;
}

export const OptionsDialog: React.FC<OptionsDialogProps> = ({ roomId, seats, code, online, onClose, onInvite, onSave, onSeats, onLeave }) => {
  const [theme, toggleTheme] = useTheme();
  const [copied, copy] = useCopy();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <Dialog title={`Room ${roomId.slice(0, 8)}`} onClose={onClose}>
      <div className="menu">
        <button type="button" onClick={onInvite}><Icon name="link" />Invite someone</button>
        {online && <button type="button" onClick={onSave}><Icon name="save" />Save now<small className="pc">{mac ? "⌘ S" : "Ctrl S"}</small></button>}
        {seats < 10 && <button type="button" onClick={onSeats}><Icon name="people" />Add seats<small>{seats} now</small></button>}
        <button type="button" onClick={() => copy(code)}>
          <Icon name={copied === "copied" ? "check" : "copy"} />
          <span aria-live="polite">{copied === "copied" ? "Code copied" : copied === "failed" ? "Couldn’t copy" : "Copy code"}</span>
        </button>
        <button type="button" onClick={toggleTheme}><Icon name={theme === "dark" ? "sun" : "moon"} />Use {theme === "dark" ? "light" : "dark"} theme</button>
        <button type="button" className="danger" onClick={onLeave}><Icon name="leave" />Leave room</button>
      </div>
    </Dialog>
  );
};
