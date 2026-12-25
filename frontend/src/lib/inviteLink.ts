// Invite links: /rooms/<id>#key=<key>. The key is in the fragment so it never reaches a server URL log.

export const INVALID_LINK = "This invite link isn't valid";

export interface Invite {
  roomId: string;
  key: string | null; // null for old rooms
}

export function buildInvitePath(roomId: string, key: string | null): string {
  const hash = key ? `#key=${encodeURIComponent(key)}` : "";
  return `/rooms/${encodeURIComponent(roomId)}${hash}`;
}

/** Reads a pasted link or a bare room ID. */
export function parseInvite(text: string): Invite | null {
  const input = text.trim();
  if (!input) return null;
  if (!/(^|\/)rooms\//.test(input)) {
    // Part of a link: used as an ID, its key would end up in a server URL.
    return input.includes("#") ? null : { roomId: input, key: null };
  }

  // A full stop picked up from the sentence the link was in.
  const link = input.replace(/\.+$/, "");
  const match = link.match(/(?:^|\/)rooms\/([^/?#]+)/);
  if (!match) return null;

  // Only characters a key can have, so a bracket or comma after the link is left out.
  const key = link.match(/#key=([A-Za-z0-9_-]+)/)?.[1] ?? null;
  try {
    const roomId = decodeURIComponent(match[1]).trim();
    if (!roomId) return null;
    return { roomId, key };
  } catch {
    return null; // broken % escape
  }
}

export function roomKeyHeader(key: string | null): Record<string, string> {
  return key ? { "X-Room-Key": key } : {};
}

export function joinErrorMessage(status: number): string {
  if (status === 404) return INVALID_LINK;
  if (status === 403) return "Room is full";
  if (status === 409) return "User with this name already exists";
  return "Server error";
}
