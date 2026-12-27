import { useCallback, useEffect, useRef, useState } from "react";
import { User, WsMessage } from "../types";

const BACKEND_WS_BASE = process.env.REACT_APP_BACKEND_HTTP || "ws://localhost:8000";

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected" | "invalid" | "full";

// Why the server refuses: a wrong or missing key or no such room, or no seat.
const REFUSALS: Record<number, ConnectionStatus> = { 4404: "invalid", 4403: "full" };

// Waits between tries, in ms. After the last one the user has to ask for more.
export const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 15000, 15000, 15000];

interface Handlers {
  /** The whole shared text. With reset, the page must drop its own copy. */
  onSync?: (doc: string, update: string, reset: boolean) => void;
  /** A change someone else made. */
  onEdit?: (update: string, sender: string) => void;
  onUsers?: (users: User[], seats?: number) => void;
}

export function useWebSocket(roomId: string | null, username: string | null, roomKey: string | null, handlers: Handlers = {}) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<() => void>(() => {});
  // Number of the last SYNC on this connection. The server ignores changes with
  // an older one. Null until the text is here.
  const syncRef = useRef<number | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");

  const handlerRef = useRef(handlers);
  handlerRef.current = handlers;

  useEffect(() => {
    if (!roomId || !username) return;

    const url = `${BACKEND_WS_BASE}/ws/${encodeURIComponent(roomId)}/${encodeURIComponent(username)}?refusals=1&sync=1`;
    let stopped = false;
    let failures = 0;
    let timer: number | undefined;

    const connect = () => {
      window.clearTimeout(timer);
      const ws = new WebSocket(url);
      wsRef.current = ws;
      syncRef.current = null;
      const isCurrent = () => !stopped && wsRef.current === ws;

      // Must be the first message: protected rooms wait for it.
      ws.onopen = () => ws.send(JSON.stringify({ type: "JOIN", key: roomKey }));

      ws.onmessage = (ev: MessageEvent) => {
        if (!isCurrent()) return;
        try {
          const msg: WsMessage = JSON.parse(ev.data);
          if (msg.type === "REFUSED") {
            // The close that follows can arrive much later, without its code.
            wsRef.current = null;
            ws.close();
            return setStatus(REFUSALS[msg.code] ?? "disconnected");
          }
          if (msg.type === "SYNC") {
            // Only now can anyone type. Changes made earlier would be missing somewhere.
            failures = 0;
            syncRef.current = msg.sync;
            handlerRef.current.onSync?.(msg.doc, msg.update, msg.reset);
            setStatus("connected");
          }
          // Changes that arrive before the text are part of it.
          if (msg.type === "EDIT" && syncRef.current !== null) handlerRef.current.onEdit?.(msg.update, msg.sender);
          if (msg.type === "USER_UPDATE") handlerRef.current.onUsers?.(msg.users, msg.limit);
        } catch (err) {
          if (process.env.NODE_ENV === "development") console.error("ws message error", err);
        }
      };

      ws.onclose = (ev: CloseEvent) => {
        if (!isCurrent()) return;
        wsRef.current = null;
        if (REFUSALS[ev.code]) return setStatus(REFUSALS[ev.code]);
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

    // The server can notice a closed socket many seconds late, so tell it.
    const sayGoodbye = () => {
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "LEAVE" }));
    };

    // Drops the socket without waiting for it to notice.
    const drop = () => {
      sayGoodbye();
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
    // Reloading or closing the page. If the browser brings the page back, the
    // server has ended the socket by then and we reconnect as after any drop.
    window.addEventListener("pagehide", sayGoodbye);

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("pagehide", sayGoodbye);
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

  // Without a connection nothing is lost: the next SYNC shows what is missing.
  const sendEdit = useCallback((update: string) => {
    if (syncRef.current !== null) send({ type: "EDIT", sync: syncRef.current, update });
  }, [send]);
  const sendTyping = useCallback((typing: boolean) => send({ type: "TYPING_UPDATE", typing }), [send]);
  const reconnect = useCallback(() => reconnectRef.current(), []);

  return { sendEdit, sendTyping, reconnect, status };
}
