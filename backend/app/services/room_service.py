import asyncio
import hashlib
import hmac
import json
import logging
import secrets
import time
from typing import Collection, List, Tuple
from fastapi import HTTPException
from sqlalchemy.orm import Session
from app.core.database import SessionLocal
from app.models.room import Room, RoomKey

logger = logging.getLogger(__name__)

AUTOSAVE_INTERVAL_SECONDS = 5
# Characters in a room. The page has the same limit (textLimit.ts).
MAX_CODE_LENGTH = 100_000
MAX_NAME_LENGTH = 50
# Who left keeps the seat this long. A page that loses its connection tries to
# come back for about 75 seconds.
SEAT_KEPT_SECONDS = 120

class RoomService:

    @staticmethod
    def hash_key(key) -> str:
        # Must not fail on any input: a crash would happen only for rooms that exist.
        if not isinstance(key, str):
            key = ""
        return hashlib.sha256(key.encode("utf-8", "replace")).hexdigest()

    @staticmethod
    def create_room(db: Session, username: str, limit: int):
        """Store a new room with its key hash. The key is returned only here."""
        key = secrets.token_urlsafe(32)
        room = Room(
            id=secrets.token_hex(8),
            users=[{"username": username, "online": True, "seen": time.time()}],
            limit=limit
        )
        db.add(room)
        db.flush()  # the key row refers to the room
        db.add(RoomKey(room_id=room.id, key_hash=RoomService.hash_key(key)))
        db.commit()
        db.refresh(room)
        return room, key

    @staticmethod
    def may_enter(db: Session, room_id: str, key) -> bool:
        """A room without a key row is an old room and needs no key."""
        # Same steps for a wrong key and a missing room, so they look alike.
        given = RoomService.hash_key(key)
        room = db.query(Room.id).filter(Room.id == room_id).first()
        stored = db.query(RoomKey.key_hash).filter(RoomKey.room_id == room_id).first()
        matches = hmac.compare_digest(given, stored.key_hash if stored else "")
        return room is not None and (stored is None or matches)

    @staticmethod
    def require_access(db: Session, room_id: str, key):
        if not RoomService.may_enter(db, room_id, key):
            raise HTTPException(404, "Room not found")

    @staticmethod
    def take_seat(room: Room, username: str, connected: Collection[str]) -> bool:
        """Give someone a seat, or return False when the room is full. Lock the row first.

        Members come back with their name. For someone new in a full room, those
        who have been gone longest give up their seats.
        """
        # By name, because older versions stored some members more than once.
        members = {}
        for u in room.users or []:
            members.setdefault(u["username"], dict(u))

        now = time.time()
        if username not in members:
            missing = len(members) + 1 - room.limit
            if missing > 0:
                # Entries from before have no time: gone for long.
                gone = [
                    m for m in members.values()
                    if m["username"] not in connected and now - m.get("seen", 0) >= SEAT_KEPT_SECONDS
                ]
                if len(gone) < missing:
                    return False
                for m in sorted(gone, key=lambda m: m.get("seen", 0))[:missing]:
                    del members[m["username"]]

        members.setdefault(username, {"username": username}).update(online=True, seen=now)
        room.users = list(members.values())
        return True

    @staticmethod
    def is_name_too_long(room: Room, username: str) -> bool:
        """Members from before the limit keep their names."""
        return len(username) > MAX_NAME_LENGTH and all(u["username"] != username for u in room.users or [])

    @staticmethod
    def join_room(db: Session, room_id: str, username: str, manager):
        connected = {u["username"] for u in RoomService.active_user_objs(manager, room_id)}
        # Only a live connection blocks a name: the stored flag can stick after a crash.
        if username in connected:
            raise HTTPException(409, "User already online")

        # Lock the row: the member list is read, changed and written back.
        room = db.query(Room).filter(Room.id == room_id).with_for_update().first()
        if not room:
            raise HTTPException(404, "Room does not exist")
        if RoomService.is_name_too_long(room, username):
            raise HTTPException(422, "The name is too long")
        if not RoomService.take_seat(room, username, connected):
            raise HTTPException(403, "Room is full")

        db.commit()
        db.refresh(room)
        return room

    # The methods below open a short session per call. A WebSocket stays open for
    # hours, so it must not hold a session: that pins a pooled connection and keeps
    # serving (and writing back) an outdated copy of the room.

    @staticmethod
    def enter_room(room_id: str, username: str, connected: Collection[str]) -> bool:
        """Take a seat for a live connection. False when there is none."""
        with SessionLocal() as db:
            room = db.query(Room).filter(Room.id == room_id).with_for_update().one()
            if RoomService.is_name_too_long(room, username) or not RoomService.take_seat(room, username, connected):
                return False
            db.commit()
            return True

    @staticmethod
    def mark_user_offline(room_id: str, username: str):
        with SessionLocal() as db:
            room = db.query(Room).filter(Room.id == room_id).with_for_update().first()
            if not room:
                return

            users = [dict(u) for u in room.users or []]
            for u in users:
                if u.get("username") == username:
                    u["online"] = False
                    u["typing"] = False
                    u["seen"] = time.time()
            room.users = users
            db.commit()

    @staticmethod
    def get_members(room_id: str) -> Tuple[List[str], int]:
        """Everyone with a seat, and the number of seats."""
        with SessionLocal() as db:
            room = db.query(Room).filter(Room.id == room_id).first()
            return ([u["username"] for u in (room.users or [])], room.limit) if room else ([], 0)

    @staticmethod
    def clean_code(code: str) -> str:
        """Drop NULs (PostgreSQL rejects them) and replace lone surrogates (not valid UTF-8)."""
        return code.replace("\x00", "").encode("utf-8", "replace").decode("utf-8")

    @staticmethod
    def code_length(code: str) -> int:
        """A line end counts as one character. Browsers on Windows send two."""
        return len(code) - code.count("\r\n")

    @staticmethod
    def is_too_long(code: str, current: str) -> bool:
        """Rooms that are longer already, from before the limit, can only shrink."""
        return RoomService.code_length(code) > max(MAX_CODE_LENGTH, RoomService.code_length(current))

    @staticmethod
    def read_code(room_id: str) -> str:
        with SessionLocal() as db:
            return db.query(Room.code).filter(Room.id == room_id).scalar() or ""

    @staticmethod
    async def refused_code(room_id: str, code: str, manager):
        """None if the code may replace the room's code, else the code that stays."""
        if not RoomService.is_too_long(code, ""):
            return None  # nearly always: no need to know the current code
        current = manager.get_code(room_id)
        if current is None:  # nobody has edited since the room was opened
            async with manager.db_lock(room_id):
                saved = await asyncio.to_thread(RoomService.read_code, room_id)
            live = manager.get_code(room_id)  # someone may have edited meanwhile
            current = saved if live is None else live
        return current if RoomService.is_too_long(code, current) else None

    @staticmethod
    def write_code(room_id: str, code: str):
        with SessionLocal() as db:
            db.query(Room).filter(Room.id == room_id).update({Room.code: code})
            db.commit()

    @staticmethod
    async def save_live_code(room_id: str, manager):
        """Persist a room's in-memory code if it changed. Kept for retry on failure."""
        async with manager.db_lock(room_id):
            if room_id in manager.unsaved:
                code = manager.get_code(room_id)
                # Cleared first, so an edit arriving mid-save marks the room again.
                manager.unsaved.discard(room_id)
                try:
                    await asyncio.to_thread(RoomService.write_code, room_id, code)
                except asyncio.CancelledError:
                    manager.unsaved.add(room_id)
                    raise
                except Exception:
                    manager.unsaved.add(room_id)
                    logger.exception("Failed to save live code, will retry")
        manager.discard_if_idle(room_id)

    @staticmethod
    async def save_all_live_code(manager):
        for room_id in list(manager.unsaved):
            await RoomService.save_live_code(room_id, manager)

    @staticmethod
    async def autosave_loop(manager):
        while True:
            await asyncio.sleep(AUTOSAVE_INTERVAL_SECONDS)
            await RoomService.save_all_live_code(manager)

    @staticmethod
    def active_user_objs(manager, room_id: str):

        try:
            conns = manager.active_connections.get(room_id, [])
            return [
                {
                    "username": c["username"],
                    "typing": c.get("typing", False),
                    "online": True
                }
                for c in conns
            ]
        except Exception:
            logger.exception("Error getting active user objects")
            return []

    @staticmethod
    async def send_user_list(room_id: str, manager, use_known_members: bool = False):
        try:
            members = manager.members.get(room_id) if use_known_members else None
            if members is None:
                async with manager.db_lock(room_id):
                    members = await asyncio.to_thread(RoomService.get_members, room_id)
                if room_id in manager.active_connections:
                    manager.members[room_id] = members
            usernames, limit = members

            # Read after the database call, so the list we send is current.
            active_users = RoomService.active_user_objs(manager, room_id)
            active_names = {u["username"] for u in active_users}

            offline_users = []
            for uname in usernames:
                if uname not in active_names:
                    offline_users.append({
                        "username": uname,
                        "online": False,
                        "typing": False
                    })

            final_list = active_users + offline_users
            msg = json.dumps({"type": "USER_UPDATE", "users": final_list, "limit": limit})
            async with manager._get_lock(room_id):
                sockets = [c["socket"] for c in manager.active_connections.get(room_id, [])]

            dead_sockets = []
            for s in sockets:
                if not await manager._safe_send(s, msg):
                    dead_sockets.append(s)
            
            if dead_sockets:
                await manager.remove_dead_sockets(room_id, dead_sockets)
        except Exception:
            logger.exception("Failed to send user list")