import { Invite, roomKeyHeader } from "./inviteLink";

const BASE = process.env.REACT_APP_BACKEND_HTTP;

export type JoinResult = { ok: true; limit: number } | { ok: false; reason: "taken" | "full" | "invalid" | "server" };

/** "limit": too many new rooms from this network. Throws when anything else goes wrong. */
export async function createRoom(username: string, limit: number): Promise<{ roomId: string; key: string } | "limit"> {
  const res = await fetch(`${BASE}/rooms?username=${encodeURIComponent(username)}&limit=${limit}`, { method: "POST" });
  if (res.status === 429) return "limit";
  if (!res.ok) throw new Error(`create: ${res.status}`);
  return res.json();
}

export async function joinRoom(invite: Invite, username: string): Promise<JoinResult> {
  try {
    const res = await fetch(
      `${BASE}/rooms/${encodeURIComponent(invite.roomId)}?username=${encodeURIComponent(username)}`,
      { headers: roomKeyHeader(invite.key) }
    );
    if (res.ok) return { ok: true, limit: (await res.json()).limit };
    if (res.status === 404) return { ok: false, reason: "invalid" };
    if (res.status === 403) return { ok: false, reason: "full" };
    if (res.status === 409) return { ok: false, reason: "taken" };
  } catch {
    // no connection
  }
  return { ok: false, reason: "server" };
}

export async function saveRoom(roomId: string, key: string | null, username: string, code: string): Promise<"saved" | "invalid" | "long" | "server"> {
  try {
    const res = await fetch(`${BASE}/rooms/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...roomKeyHeader(key) },
      body: JSON.stringify({ roomId, username, code }),
    });
    // 304: the server already had this text.
    if (res.ok || res.status === 304) return "saved";
    if (res.status === 413) return "long";
    return res.status === 404 ? "invalid" : "server";
  } catch {
    return "server";
  }
}

/** Returns an error to show, or null when it worked. */
export async function setSeats(roomId: string, key: string | null, seats: number): Promise<string | null> {
  try {
    const res = await fetch(`${BASE}/rooms/${encodeURIComponent(roomId)}/limit?new_limit=${seats}`, {
      method: "PATCH",
      headers: roomKeyHeader(key),
    });
    if (res.ok) return null;
    // The page does not hear about seats someone else has added.
    if (res.status === 400) return "Someone else has already added seats. Pick a higher number.";
    if (res.status === 404) return "This invite link isn’t valid any more.";
  } catch {
    // no connection
  }
  return "The seats weren’t added. Check your connection and try again.";
}
