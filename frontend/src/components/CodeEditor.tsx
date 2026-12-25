// src/components/CodeEditor.tsx
import React, { useEffect, useRef, useState, useCallback } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import { useSelector, useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { RootState } from "../store/store";
import { setCode, setUsers, resetAll, setRoomLimit } from "../store/editorSlice";
import { useWebSocket } from "../hooks/useWebSocket";
import { useAutocomplete } from "../hooks/useAutocomplete";
import { useDebouncedTyping } from "../hooks/useDebouncedTyping";
import { INVALID_LINK, buildInvitePath, roomKeyHeader } from "../lib/inviteLink";
import { applyRemoteChange } from "../lib/applyRemoteChange";
import ConfirmModal from "./ConfirmModal";
import "../App.css";
import ModalInput from "./ModalInput";

const STATUS_TEXT = {
  connecting: "Connecting…",
  connected: "Connected",
  disconnected: "Disconnected",
  invalid: INVALID_LINK,
};

const CodeEditor: React.FC = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { roomId, roomKey, username, users, code ,roomLimit} = useSelector(
    (s: RootState) => s.editor
  );
  const [editLimitOpen, setEditLimitOpen] = useState(false);

  const editorRef = useRef<any | null>(null);
  const monacoRef = useRef<any | null>(null);
  const applyingRemoteRef = useRef(false);
  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false);
  // Popup state
  const [popup, setPopup] = useState<{
    type: "success" | "error" | "info";
    message: string;
  } | null>(null);

  const showPopup = (type: any, message: string) => {
    setPopup({ type, message });
    setTimeout(() => setPopup(null), 2300);
  };

  // confirm disconnect modal
  const [confirmOpen, setConfirmOpen] = useState(false);

  const receiveCode = (newCode: string) => {
    let shown: string | null = null;
    applyingRemoteRef.current = true;
    try {
      shown = applyRemoteChange(editorRef.current, newCode);
    } finally {
      applyingRemoteRef.current = false;
    }
    // Store exactly what the editor shows. If they differ, the Editor component
    // replaces the whole text and the cursor jumps to the end.
    dispatch(setCode(shown ?? newCode));
  };

  // websocket handlers update redux
  const { sendCode, sendTyping, close, isOpen, status } = useWebSocket(roomId, username, roomKey, {
    onCode: receiveCode,
    onUsers: (newUsers) =>dispatch(setUsers({ users: newUsers, limit: roomLimit})) 

  });

  const { init: initAutocomplete, fetchSuggestions } = useAutocomplete();

  const { handleEdit, clear } = useDebouncedTyping(
    (isTyping) => sendTyping(isTyping),
    (editorInstance) => {
      try {
        const pos = editorInstance.getPosition();
        const model = editorInstance.getModel();
        if (!pos || !model) return;
        const wordInfo = model.getWordUntilPosition(pos);
        const currentWord = wordInfo?.word || "";
        fetchSuggestions(currentWord);
      } catch (err) {
        console.error(err);
      }
    },
    400
  );

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    initAutocomplete(monaco, editor);
  };

  const onEdit = useCallback(
    (value: string | undefined) => {
      // Someone else's change: sending it back would loop.
      if (applyingRemoteRef.current) return;
      const text = value ?? "";
      dispatch(setCode(text));
      sendCode(text);

      if (editorRef.current) handleEdit(editorRef.current);
    },
    [dispatch, sendCode, handleEdit]
  );

  // API: Save Room Code
 const saveCode = async () => {
  if (!roomId || !username) return showPopup("error", "Missing room or username.");
  try {
    const res = await fetch(`${process.env.REACT_APP_BACKEND_HTTP}/rooms/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...roomKeyHeader(roomKey) },
      body: JSON.stringify({
        roomId,
        username,
        code
      }),
    });

    // Handle based on Status Code
    if (res.status === 200) {
      showPopup("success", "Code saved successfully!");
    } 
    else if (res.status === 304) {
      showPopup("info", "Already saved — no new changes.");
    } 
    else if (res.status === 404) {
      showPopup("error", INVALID_LINK);
    } 
    else {
      showPopup("error", "Unexpected server error.");
    }
  } catch (err) {
    showPopup("error", "Network / server error.");
  }
};
//edit Limit per room
const handleEditLimitSubmit = async (value: string) => {
  setEditLimitOpen(false);
  const newLimit = parseInt(value);
  if (isNaN(newLimit) || newLimit < 1 || newLimit > 10) {
    return showPopup("error", "Limit must be 1-10");
  }

  try {
    const res = await fetch(`${process.env.REACT_APP_BACKEND_HTTP}/rooms/${encodeURIComponent(roomId ?? "")}/limit?new_limit=${newLimit}`, {
      method: "PATCH",
      headers: roomKeyHeader(roomKey),
    });
    if (res.status === 404) return showPopup("error", INVALID_LINK);
    if (!res.ok) {
      const data = await res.json();
      console.log(data);
      return showPopup("error", data.detail || "Failed to update limit");
    }

    showPopup("success", `Room limit updated to ${newLimit}`);
    dispatch(setRoomLimit(newLimit));
  } catch (err) {
    showPopup("error", "Server error");
  }
};

  const copyInviteLink = async () => {
    if (!roomId) return;
    try {
      await navigator.clipboard.writeText(window.location.origin + buildInvitePath(roomId, roomKey));
      showPopup("success", "Invite link copied");
    } catch {
      showPopup("error", "Couldn't copy. Copy the link from the address bar.");
    }
  };

  useEffect(() => {
    return () => {
      clear();
      sendTyping(false);
      close();
    };
  }, [clear, close, sendTyping]);

  if (!roomId)
    return (
      <div className="code-editor-container card">
        <p className="empty-state">Join a room to start coding</p>
      </div>
    );

  const onlineCount = users.filter((u) => u.online).length;
  const linkWarning = roomKey && status !== "invalid" ? " Copy the invite link first. It is the only way back in." : "";

  return (
    <>
      {/* POPUP */}
      {popup && (
        <div className="popup-container">
          <div className={`popup popup-${popup.type}`} role="status">
            <span>{popup.message}</span>
            <button className="popup-close" onClick={() => setPopup(null)}>
              ×
            </button>
          </div>
        </div>
      )}

      <div className="code-editor-container card">
        <div className="editor-header" style={{ flexWrap: "wrap", gap: "8px" }}>
          {/* Left */}
          <div className="header-left">
            <h2 className="editor-title">Editor</h2>
            <div className="connection-status" role="status">
              <span className={`status-dot ${status === "connected" ? "connected" : ""}`} />
              {STATUS_TEXT[status]}
            </div>
          </div>

          {/* SAVE BUTTON */}
          <div className="room-info" style={{ gap: "8px", flexWrap: "wrap" }}>
            <button className="btn btn-primary" onClick={() => setSaveConfirmOpen(true)} style={{ padding: "8px 14px" }}> 
              Save
            </button>

            <button className="btn btn-secondary-limit" onClick={() => setEditLimitOpen(true)} style={{ padding: "8px 14px" }}>
              Limit
            </button>
            <button className="btn btn-primary" onClick={copyInviteLink} style={{ padding: "8px 14px" }}>
              Copy invite link
            </button>
            <span className="room-badge">Room ID: {roomId}</span>

            <button
              className="btn btn-secondary"
              onClick={() => setConfirmOpen(true)}
              aria-label="Disconnect"
            >
              Disconnect
            </button>
          </div>
        </div>

        {/* USERS LIST */}
        <div className="users-section">
          <div className="users-header">
            <strong>Users</strong>
            <span className="users-count">
              Total: {users.length} | Online: {onlineCount} | Limit: {roomLimit ?? "-"}
            </span>
          </div>

          <div className="users-list">
            {users.map((u, idx) => (
              <div
                className={`user-badge ${u.online ? "online" : "offline"}`}
                key={u.username + idx}
                title={`${u.username}${u.typing ? " (typing)" : ""}`}
              >
                <span className="badge-avatar">
                  {u.username?.[0]?.toUpperCase()}
                </span>
                {u.username} {u.typing && "✍️"}
              </div>
            ))}
          </div>
        </div>

        {/* MONACO EDITOR */}
        <div className="editor-wrapper">
          <Editor
            height="70vh"
            defaultLanguage="python"
            value={code}
            theme="vs-dark"
            onChange={onEdit}
            onMount={handleEditorMount}
            options={{
              minimap: { enabled: false },
              tabSize: 2,
              insertSpaces: true,
            }}
          />
        </div>

        {/* Confirm Disconnect */}
        {confirmOpen && (
          <ConfirmModal
            title="Disconnect?"
            message={
              (isOpen()
                ? `Are you sure you want to disconnect from room "${roomId}"?`
                : "Connection lost. Edits made since then were not saved. Copy anything you need before disconnecting.") +
              linkWarning
            }
            onConfirm={() => {
              // No save here: the server saves when we leave, and after a dropped
              // connection our copy may be older than what others have written.
              dispatch(resetAll());
              setConfirmOpen(false);
              navigate("/", { replace: true });
            }}
            onCancel={() => setConfirmOpen(false)}
          />
        )}
        {saveConfirmOpen && (
          <ConfirmModal
          title="Save Code?"
          message="Are you sure you want to save the current code?"
          onConfirm={() => {
        saveCode();
        setSaveConfirmOpen(false);
        }}
        onCancel={() => setSaveConfirmOpen(false)}/>
        )}
        {editLimitOpen && (
        <ModalInput
          title="Edit Room Limit"
          placeholder="Enter new limit (1-10)"
          onSubmit={handleEditLimitSubmit}
          onClose={() => setEditLimitOpen(false)}
        />
        )}

      </div>
    </>
  );
};

export default React.memo(CodeEditor);
