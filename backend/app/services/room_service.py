import asyncio
import hashlib
import hmac
import json
import logging
import secrets
from typing import List
from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy.ext.mutable import MutableDict
from app.core.database import SessionLocal
from app.models.room import Room, RoomKey

logger = logging.getLogger(__name__)

AUTOSAVE_INTERVAL_SECONDS = 5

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
            users=[{"username": username, "online": True}],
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
    def join_room(db: Session, room_id: str, username: str):
        # Lock the row: the member list is read, changed and written back.
        room = db.query(Room).filter(Room.id == room_id).with_for_update().first()

        if not room:

            raise HTTPException(404, "Room does not exist")

        users_list = room.users or []
        room.users = [MutableDict(u) for u in users_list]
        
        active_usernames = {u["username"] for u in room.users}

        if len(room.users) >= room.limit and username not in active_usernames:
            raise HTTPException(403, "Room is full")

        existing_user = next((u for u in room.users if u["username"] == username.lower()), None)

        if existing_user:
            if existing_user.get("online"):
                raise HTTPException(409, "User already online")
            existing_user["online"] = True
        else:
            room.users.append(MutableDict({"username": username, "online": True}))

        db.commit()
        db.refresh(room)
        return room

    # The methods below open a short session per call. A WebSocket stays open for
    # hours, so it must not hold a session: that pins a pooled connection and keeps
    # serving (and writing back) an outdated copy of the room.

    @staticmethod
    def mark_user_online(room_id: str, username: str) -> str:
        """Add or update the member of an existing room. Returns its saved code."""
        with SessionLocal() as db:
            room = db.query(Room).filter(Room.id == room_id).with_for_update().one()

            users = [dict(u) for u in room.users or []]
            existing = next((u for u in users if u.get("username") == username), None)
            if existing:
                existing["online"] = True
            else:
                users.append({"username": username, "online": True})
            room.users = users
            code = room.code or ""
            db.commit()
            return code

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
            room.users = users
            db.commit()

    @staticmethod
    def get_usernames(room_id: str) -> List[str]:
        with SessionLocal() as db:
            room = db.query(Room).filter(Room.id == room_id).first()
            return [u["username"] for u in (room.users or [])] if room else []

    @staticmethod
    def clean_code(code: str) -> str:
        """Drop NULs (PostgreSQL rejects them) and replace lone surrogates (not valid UTF-8)."""
        return code.replace("\x00", "").encode("utf-8", "replace").decode("utf-8")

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
    async def send_user_list(room_id: str, manager):
        try:
            async with manager.db_lock(room_id):
                usernames = await asyncio.to_thread(RoomService.get_usernames, room_id)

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
            msg = json.dumps({"type": "USER_UPDATE", "users": final_list})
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