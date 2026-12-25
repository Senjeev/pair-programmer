// src/App.tsx
import React, { useState, useRef, useEffect, useCallback } from "react";
import { Provider, useDispatch, useSelector } from "react-redux";
import { store, RootState } from "./store/store";
import { setRoomId, setRoomKey, setRoomLimit, setUsername } from "./store/editorSlice";
import {
  INVALID_LINK,
  Invite,
  buildInvitePath,
  joinErrorMessage,
  parseInvite,
  roomKeyHeader,
} from "./lib/inviteLink";
import CodeEditor from "./components/CodeEditor";
import { BrowserRouter as Router, useLocation, useNavigate } from "react-router-dom";
import Popup from "./components/Popup";
import ModalInput from "./components/ModalInput";
import "./App.css";
import BackgroundRays from "./components/BackgroundRays";

interface RoomManagerProps {
  addPopup: (message: string, type?: "success" | "error" | "info") => void;
}

const RoomManager: React.FC<RoomManagerProps> = ({ addPopup }) => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [enteredUsername, setEnteredUsername] = useState("");
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [limitModalOpen, setLimitModalOpen] = useState(false);

  const roomId = useSelector((s: RootState) => s.editor.roomId);

  const alreadyConnected = () => {
    if (roomId) {
      addPopup("You are already in a room. Disconnect first.", "error");
      return true;
    }
    return false;
  };

  // Step 1: Ask username & then room limit
  const createRoom = async () => {
    if (alreadyConnected()) return;

    // TRIM HERE
    const trimmedUsername = enteredUsername.trim();

    if (!trimmedUsername) return addPopup("Enter username", "error");
    if (trimmedUsername.length < 3) return addPopup("Username should have atleast 3 characters", "error");

    // Open modal to ask for room limit
    setLimitModalOpen(true);
  };

  const handleLimitSubmit = async (limitInput: string) => {
    setLimitModalOpen(false);
    
    // TRIM HERE
    const trimmedUsername = enteredUsername.trim();

    const limit = parseInt(limitInput);
    if (isNaN(limit) || limit < 1 || limit > 10) {
      return addPopup("Room limit must be 1-10", "error");
    }

    try {
      // Use trimmedUsername in API call
      const res = await fetch(
        `${process.env.REACT_APP_BACKEND_HTTP}/rooms?username=${encodeURIComponent(trimmedUsername)}&limit=${limit}`,
        { method: "POST" }
      );

      if (!res.ok) {
        addPopup("Server error", "error");
        return;
      }

      const data = await res.json();

      // Store trimmed values in Redux
      dispatch(setUsername(trimmedUsername));
      dispatch(setRoomKey(data.key));
      dispatch(setRoomId(data.roomId));
      addPopup(`Room created!`, "success");
      dispatch(setRoomLimit(limit));
      navigate(buildInvitePath(data.roomId, data.key), { replace: true });

    } catch (err) {
      console.log(err);
      addPopup("Server error", "error");
    }
  };

  const joinRoom = async () => {
    if (alreadyConnected()) return;
    
    // TRIM HERE
    const trimmedUsername = enteredUsername.trim();

    if (!trimmedUsername) return addPopup("Enter username", "error");
    if (trimmedUsername.length < 3) return addPopup("Username should have atleast 3 characters", "error");
    
    setRoomModalOpen(true);
  };

  const handleRoomSubmit = async (linkInput: string) => {
    setRoomModalOpen(false);

    // TRIM BOTH INPUTS HERE
    const trimmedLink = linkInput.trim();
    const trimmedUsername = enteredUsername.trim();

    if (!trimmedLink) return addPopup("Invite link required", "error");
    const invite = parseInvite(trimmedLink);
    if (!invite) return addPopup(INVALID_LINK, "error");

    try {
      // Use trimmed values in API call
      const res = await fetch(
        `${process.env.REACT_APP_BACKEND_HTTP}/rooms/${encodeURIComponent(invite.roomId)}?username=${encodeURIComponent(trimmedUsername)}`,
        { headers: roomKeyHeader(invite.key) }
      );

      if (!res.ok) return addPopup(joinErrorMessage(res.status), "error");

      const data = await res.json();
      
      // Store trimmed values in Redux
      dispatch(setUsername(trimmedUsername));
      dispatch(setRoomKey(invite.key));
      dispatch(setRoomId(invite.roomId));
      dispatch(setRoomLimit(data.limit));
      addPopup("Joined room successfully!", "success");
      navigate(buildInvitePath(invite.roomId, invite.key), { replace: true });
    } catch {
      addPopup("Server error", "error");
    }
  };

  return (
    <div className="room-manager-wrapper">
      <div className="room-manager card">
        <h2>Join or Create Room</h2>

        <label className="label">Your Username</label>
        <input
          className="input"
          placeholder="Enter username..."
          value={enteredUsername}
          onChange={(e) => setEnteredUsername(e.target.value)}
        />

        <div className="room-actions">
          <button className="btn btn-primary" onClick={createRoom}>
            Create Room
          </button>
          <button className="btn btn-secondary" onClick={joinRoom}>
            Join Room
          </button>
        </div>
      </div>

      {/* Modal for entering room ID */}
      {roomModalOpen && (
        <ModalInput
          title="Join Room"
          placeholder="Paste invite link"
          onSubmit={handleRoomSubmit}
          onClose={() => setRoomModalOpen(false)}
        />
      )}

      {/* Modal for entering room limit */}
      {limitModalOpen && (
        <ModalInput
          title="Set Room Limit"
          placeholder="Max users (1-10)"
          onSubmit={handleLimitSubmit}
          onClose={() => setLimitModalOpen(false)}
        />
      )}
    </div>
  );
};


const RoomUrlHandler: React.FC<{ addPopup: (m: string, t?: any) => void }> = ({ addPopup }) => {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const hasRun = useRef(false);

  const [usernameModalOpen, setUsernameModalOpen] = useState(false);
  const [pendingInvite, setPendingInvite] = useState<Invite | null>(null);

  // A failed join keeps the address, which may be the only copy of the link,
  // unless the link itself is invalid.
  const handleAutoJoin = useCallback(async (invite: Invite, username: string) => {
    const safeUsername = username.trim();

    try {
      const res = await fetch(
        `${process.env.REACT_APP_BACKEND_HTTP}/rooms/${encodeURIComponent(invite.roomId)}?username=${encodeURIComponent(safeUsername)}`,
        { headers: roomKeyHeader(invite.key) }
      );

      if (!res.ok) {
        addPopup(joinErrorMessage(res.status), "error");
        if (res.status === 404) navigate("/");
        return;
      }

      const data = await res.json();
      dispatch(setUsername(safeUsername));
      dispatch(setRoomKey(invite.key));
      dispatch(setRoomId(invite.roomId));
      dispatch(setRoomLimit(data.limit));
      addPopup("Joined via URL!", "success");
      // Drops ?username=, or a friend given this address would join under our name.
      navigate(buildInvitePath(invite.roomId, invite.key), { replace: true });
    } catch {
      addPopup("Server error", "error");
    }
  }, [addPopup, navigate, dispatch]);


  useEffect(() => {
    if (hasRun.current) return;
    hasRun.current = true;

    // Match /rooms/<id>
    if (!/\/rooms\/[^/]+/.test(pathname)) return;

    const invite = parseInvite(pathname + search + hash);
    if (!invite) {
      addPopup(INVALID_LINK, "error");
      navigate("/");
      return;
    }
    setPendingInvite(invite);

    // Read username from query
    const query = new URLSearchParams(search);
    const rawUsername = query.get("username");

    if (rawUsername) {
      // Trim username from URL parameters
      const trimmedUsername = rawUsername.trim();
      handleAutoJoin(invite, trimmedUsername);
    } else {
      // Ask for username
      setUsernameModalOpen(true);
    }
  }, [pathname, search, hash, handleAutoJoin, addPopup, navigate]);


  const handleUsernameSubmit = async (userInput: string) => {
    setUsernameModalOpen(false);
    
    // TRIM HERE
    const trimmedInput = userInput.trim();

    if (!trimmedInput) return addPopup("Username required", "error");

    if (!pendingInvite) return;

    handleAutoJoin(pendingInvite, trimmedInput);
  };

  return (
    <>
      {usernameModalOpen && (
        <ModalInput
          title="Enter your username"
          placeholder="Username..."
          onSubmit={handleUsernameSubmit}
          onClose={() => setUsernameModalOpen(false)}
        />
      )}
    </>
  );
};


export default function App() {
  const [popups, setPopups] = useState<
    { id: number; message: string; type: "success" | "error" | "info" }[]
  >([]);

  const addPopup = (message: string, type: "success" | "error" | "info" = "info") => {
    const id = Date.now();
    setPopups((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setPopups((prev) => prev.filter((p) => p.id !== id)), 3000);
  };

  return (
    <Provider store={store}>
      <Router>
        <BackgroundRays />

        <div className="popup-container">
          {popups.map((p) => (
            <Popup
              key={p.id}
              message={p.message}
              type={p.type}
              onClose={() => setPopups((prev) => prev.filter((popup) => popup.id !== p.id))}
            />
          ))}
        </div>

        <div className="App">
          <header className="app-header">
            <h1 className="app-title">PAIR - PROGRAMMING</h1>
            <p className="app-subtitle">Real-time collaborative coding</p>
          </header>

          <main className="app-main">
            <RoomUrlHandler addPopup={addPopup} />
            <RoomManager addPopup={addPopup} />
            <CodeEditor />
          </main>
        </div>
      </Router>
    </Provider>
  );
}