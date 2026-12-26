/** Characters in a room. The server has the same limit (room_service.py). */
export const MAX_TEXT = 100_000;

/** A line end counts as one character. On Windows the editor stores two. */
export const textLength = (text: string) => text.length - (text.match(/\r\n/g)?.length ?? 0);

/** Rooms that are longer already, from before the limit, can only shrink. */
export const isTooLong = (next: string, before: string) =>
  next.length > MAX_TEXT && textLength(next) > Math.max(MAX_TEXT, textLength(before));

/** So close that a single letter may be refused. */
export const isNearLimit = (text: string) => text.length > MAX_TEXT - 1000;
