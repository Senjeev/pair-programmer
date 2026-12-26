import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import "../styles/entry.css";
import { SiteHeader } from "../ui/SiteHeader";
import { NameField, NamePreview, Problem, SubmitButton, pointAt } from "../ui/EntryParts";
import { useSubmit } from "../ui/useSubmit";
import { useTitle } from "../ui/hooks";
import { parseInvite } from "../lib/inviteLink";
import { joinRoom } from "../lib/roomApi";
import { useEnterRoom } from "./useEnterRoom";
import { MessagePage } from "./MessagePage";

const InvalidLink: React.FC = () => (
  <MessagePage title="This invite link isn’t valid">
    <p>Part of it may be missing. Ask for the link again and check that the end, starting with “#key=”, comes along.</p>
    <div className="acts">
      <Link className="btn btn-primary btn-lg" to="/start?mode=join">Paste another link</Link>
      <Link className="btn btn-secondary btn-lg" to="/start">Create a room</Link>
    </div>
  </MessagePage>
);

/** What someone sees after opening an invite link. */
export const InviteEntry: React.FC = () => {
  const { pathname, search, hash } = useLocation();
  const [invite] = useState(() => parseInvite(pathname + search + hash));
  // Old links could carry a name, and joined with it at once.
  const [nameInLink] = useState(() => new URLSearchParams(search).get("username")?.trim() ?? "");
  const enterRoom = useEnterRoom();
  const { busy, slow, setBusy } = useSubmit();
  const [name, setName] = useState(nameInLink);
  const [nameError, setNameError] = useState("");
  const [problem, setProblem] = useState<"" | "full" | "server">("");
  const [invalid, setInvalid] = useState(!invite);
  const nameRef = useRef<HTMLInputElement>(null);
  const tried = useRef(false);
  useTitle("Join a room – Pair Programmer");

  const join = useCallback(async (username: string) => {
    if (!invite) return;
    setProblem("");
    setBusy(true);
    const result = await joinRoom(invite, username);
    if (result.ok) return enterRoom(invite, username, result.limit);
    setBusy(false);
    if (result.reason === "invalid") return setInvalid(true);
    if (result.reason === "taken") {
      setNameError("Someone with this name is in the room right now. Pick another one.");
      pointAt(nameRef.current);
    } else {
      setProblem(result.reason);
    }
  }, [invite, enterRoom, setBusy]);

  useEffect(() => {
    if (!nameInLink || tried.current) return;
    tried.current = true;
    join(nameInLink);
  }, [nameInLink, join]);

  if (invalid) return <InvalidLink />;

  return (
    <div className="shell">
      <SiteHeader />
      <main className="entry">
        <div className="form-side">
          <div className="form-in">
            <h1>You’re invited to write Python together</h1>
            <p className="sub">Choose the name the others will see. No account needed.</p>
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (busy) return;
                const username = name.trim();
                // Short names are allowed here: people who joined by link may
                // already hold a seat with one and need it to come back.
                if (!username) {
                  setNameError("Enter a name so the others know who you are.");
                  return pointAt(nameRef.current);
                }
                join(username);
              }}
            >
              <div role="alert" className="note-slot">
                {problem === "full" && <Problem title="This room is full.">Someone inside can add a seat. Or wait until someone leaves: their seat is free two minutes later. If you were just here, use the same name.</Problem>}
                {problem === "server" && <Problem title="We couldn’t reach the room.">Check your connection and try again.</Problem>}
              </div>
              <NameField value={name} error={nameError} inputRef={nameRef} onChange={(value) => { setName(value); setNameError(""); }} />
              <SubmitButton busy={busy} slow={slow} label="Join room" busyLabel="Joining room" />
            </form>
          </div>
        </div>
        <NamePreview name={name} />
      </main>
    </div>
  );
};
