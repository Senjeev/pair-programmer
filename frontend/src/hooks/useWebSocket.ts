// src/hooks/useWebSocket.ts
import { useEffect, useRef, useState, useCallback } from "react";
import { WsMessage } from "../types";

const BACKEND_WS_BASE =
  process.env.REACT_APP_BACKEND_HTTP || "ws://localhost:8000";

export type ConnectionStatus = "connecting" | "connected" | "disconnected" | "invalid";

// Close code the server uses for a wrong or missing key and for no such room.
const INVALID_LINK_CODE = 4404;

export function useWebSocket(
  roomId: string | null,
  username: string | null,
  roomKey: string | null,
  handlers: {
    onCode?: (code: string) => void;
    onUsers?: (users: any[]) => void;
    onTyping?: (typingUsers: string[]) => void;
  } = {}
) {
  const wsRef = useRef<WebSocket | null>(null);

  const [status, setStatus] = useState<ConnectionStatus>("connecting");

  const handlerRef = useRef(handlers);
  handlerRef.current = handlers;

  useEffect(() => {
    if (!roomId || !username) return;

    setStatus("connecting");
    const url = `${BACKEND_WS_BASE}/ws/${encodeURIComponent(roomId)}/${encodeURIComponent(username)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    // Must be the first message: protected rooms wait for it.
    const handleOpen = () => ws.send(JSON.stringify({ type: "JOIN", key: roomKey }));

    const handleClose = (ev: CloseEvent) =>
      setStatus(ev.code === INVALID_LINK_CODE ? "invalid" : "disconnected");

    const handleMessage = (ev: MessageEvent) => {
      // The server sends nothing until it has let us in.
      setStatus("connected");
      try {
        const msg: WsMessage = JSON.parse(ev.data);

        const { onCode, onUsers, onTyping } = handlerRef.current;

        switch (msg.type) {
          case "CODE_UPDATE":
            onCode?.(msg.code);
            break;
          case "USER_UPDATE":
            onUsers?.(msg.users);
            break;
          case "TYPING_UPDATE":
            onTyping?.(msg.typingUsers);
            break;
        }
      } catch (err) {
        if (process.env.NODE_ENV === "development") {
          console.error("ws parse error", err);
        }
      }
    };

    ws.addEventListener("open", handleOpen);
    ws.addEventListener("message", handleMessage);
    ws.addEventListener("close", handleClose);

    return () => {
      ws.removeEventListener("open", handleOpen);
      ws.removeEventListener("message", handleMessage);
      ws.removeEventListener("close", handleClose);
      try {
        ws.close();
      } catch {}
      wsRef.current = null;
    };
  }, [roomId, username, roomKey]);

  const send = useCallback((payload: object) => {
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);

  const sendCode = useCallback(
    (code: string) => send({ type: "CODE_UPDATE", code }),
    [send]
  );

  const sendTyping = useCallback(
    (typing: boolean) => send({ type: "TYPING_UPDATE", typing }),
    [send]
  );

  const close = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }
  }, []);

  const isOpen = useCallback(
    () => wsRef.current?.readyState === WebSocket.OPEN,
    []
  );

  return { sendCode, sendTyping, close, isOpen, status };
}
