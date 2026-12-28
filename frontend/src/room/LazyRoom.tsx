import React, { useEffect, useState } from "react";
import { MessagePage } from "../pages/MessagePage";

// The room's code is a file of its own, so that the first page stays small.
let loading: Promise<React.FC> | null = null;
let ready: React.FC | null = null;

/** Fetches the room's code. After a failure, the next call tries again. */
export function loadRoom(): Promise<React.FC> {
  if (!loading) {
    loading = import("./Workspace").then((file) => (ready = file.Workspace));
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/** The room, or what to show until its code is there. */
export const LazyRoom: React.FC = () => {
  const [Room, setRoom] = useState<React.FC | null>(() => ready);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let left = false;
    // An early download may just be failing, so one failure is not the end.
    loadRoom().catch(loadRoom).then(
      (room) => { if (!left) setRoom(() => room); },
      () => { if (!left) setFailed(true); }
    );
    return () => { left = true; };
  }, []);

  if (Room) return <Room />;
  if (failed) return (
    <MessagePage title="The room couldn’t be opened">
      <p>The website may have just been updated, or your connection dropped. Reload the page and enter your name again. The room is still there.</p>
      <div className="acts">
        <button type="button" className="btn btn-primary btn-lg" onClick={() => window.location.reload()}>Reload the page</button>
      </div>
    </MessagePage>
  );
  return <main className="center" style={{ minHeight: "100dvh" }}><p role="status">Opening the room…</p></main>;
};
