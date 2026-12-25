import { useCallback, useEffect, useRef, useState } from "react";
import { User, WsMessage } from "../types";

const BACKEND_WS_BASE = process.env.REACT_APP_BACKEND_HTTP || "ws://localhost:8000";

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected" | "invalid";

// Close code the server uses for a wrong or missing key and for no such room.
const INVALID_LINK_CODE = 4404;

// Waits between tries, in ms. After the last one the user has to ask for more.
export const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 15000, 15000, 15000];

interface Handlers {
  onCode?: (code: string, sender: string) => void;
  onUsers?: (users: User[]) => void;
}

export function useWebSocket(roomId: string | null, username: string | null, roomKey: string | null, handlers: Handlers = {}) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<() => void>(() => {});
  const [status, setStatus] = useState<ConnectionStatus>("connecting");

  const handlerRef = useRef(handlers);
  handlerRef.current = handlers;

  useEffect(() => {
    if (!roomId || !username) return;

    const url = `${BACKEND_WS_BASE}/ws/${encodeURIComponent(roomId)}/${encodeURIComponent(username)}`;
    let stopped = false;
    let failures = 0;
    let timer: number | undefined;

    const connect = () => {
      window.clearTimeout(timer);
      const ws = new WebSocket(url);
      wsRef.current = ws;
      const isCurrent = () => !stopped && wsRef.current === ws;

      // Must be the first message: protected rooms wait for it.
      ws.onopen = () => ws.send(JSON.stringify({ type: "JOIN", key: roomKey }));

      ws.onmessage = (ev: MessageEvent) => {
        if (!isCurrent()) return;
        // The server sends nothing until it has let us in.
        failures = 0;
        setStatus("connected");
        try {
          const msg: WsMessage = JSON.parse(ev.data);
          if (msg.type === "CODE_UPDATE") handlerRef.current.onCode?.(msg.code, msg.sender);
          if (msg.type === "USER_UPDATE") handlerRef.current.onUsers?.(msg.users);
        } catch (err) {
          if (process.env.NODE_ENV === "development") console.error("ws message error", err);
        }
      };

      ws.onclose = (ev: CloseEvent) => {
        if (!isCurrent()) return;
        wsRef.current = null;
        if (ev.code === INVALID_LINK_CODE) return setStatus("invalid");
        retry();
      };
    };

    const retry = () => {
      const delay = RETRY_DELAYS[failures++];
      if (delay === undefined) return setStatus("disconnected");
      setStatus("reconnecting");
      // Spread out, or everyone in every room comes back at the same instant.
      timer = window.setTimeout(connect, delay * (0.75 + Math.random() / 2));
    };

    // Drops the socket without waiting for it to notice.
    const drop = () => {
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };

    reconnectRef.current = () => {
      drop();
      failures = 0;
      setStatus("reconnecting");
      connect();
    };

    const handleOffline = () => {
      if (!wsRef.current) return;
      drop();
      retry();
    };
    const handleOnline = () => {
      if (!wsRef.current && failures > 0) reconnectRef.current();
    };

    setStatus("connecting");
    connect();
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      reconnectRef.current = () => {};
      drop();
    };
  }, [roomId, username, roomKey]);

  const send = useCallback((payload: object) => {
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);

  const sendCode = useCallback((code: string) => send({ type: "CODE_UPDATE", code }), [send]);
  const sendTyping = useCallback((typing: boolean) => send({ type: "TYPING_UPDATE", typing }), [send]);
  const reconnect = useCallback(() => reconnectRef.current(), []);

  return { sendCode, sendTyping, reconnect, status };
}
