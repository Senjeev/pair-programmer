/** Characters in a room. The server has the same limit (room_service.py). */
export const MAX_TEXT = 100_000;

/** Rooms that are longer already, from before the limit, can only shrink. */
export const isTooLong = (next: number, before: number) => next > Math.max(MAX_TEXT, before);
