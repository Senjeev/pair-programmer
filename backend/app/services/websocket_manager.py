from typing import List, Dict, Any, Optional, Set, Tuple
from weakref import WeakValueDictionary
from fastapi import WebSocket
import asyncio
import base64
import json
import logging

from app.services.room_service import RoomService
from app.services.shared_text import SharedText

logger = logging.getLogger(__name__)

class ConnectionManager:
    def __init__(self):
        self.active_connections: Dict[str, List[Dict[str, Any]]] = {}
        self._locks: Dict[str, asyncio.Lock] = {}
        self.latest_code: Dict[str, str] = {}
        # Rooms with a page that sends only its changes. latest_code follows these.
        self.shared: Dict[str, SharedText] = {}
        # Rooms whose latest_code has not been written to the database yet.
        self.unsaved: Set[str] = set()
        # Everyone with a seat and the number of seats, by room. Only for rooms
        # with someone connected.
        self.members: Dict[str, Tuple[List[str], int]] = {}
        # Weak values: a lock lives exactly as long as someone holds or awaits it.
        self._db_locks: "WeakValueDictionary[str, asyncio.Lock]" = WeakValueDictionary()

    def set_code(self, room_id: str, code: str):
        self.latest_code[room_id] = code
        self.unsaved.add(room_id)

    def get_code(self, room_id: str) -> Optional[str]:
        return self.latest_code.get(room_id)

    def _get_lock(self, room_id: str) -> asyncio.Lock:
        if room_id not in self._locks:
            self._locks[room_id] = asyncio.Lock()
        return self._locks[room_id]

    def db_lock(self, room_id: str) -> asyncio.Lock:
        """Runs a room's database work one step at a time, in order."""
        lock = self._db_locks.get(room_id)
        if lock is None:
            lock = self._db_locks[room_id] = asyncio.Lock()
        return lock

    def discard_if_idle(self, room_id: str):
        """Forget a room's code once nobody is connected and it is saved."""
        if room_id not in self.active_connections and room_id not in self.unsaved:
            self.latest_code.pop(room_id, None)
            self.shared.pop(room_id, None)

    async def connect(self, room_id: str, websocket: WebSocket, username: str, sync: bool = False):
        """Add an already accepted socket to the room."""
        try:
            async with self._get_lock(room_id):
                self.active_connections.setdefault(room_id, []).append({
                    "socket": websocket,
                    "username": username,
                    "typing": False,
                    # Pages that send only changes: number of the last SYNC they got.
                    "sync": 0 if sync else None
                })
        except Exception:
            logger.exception("Failed to connect websocket")
            try:
                await websocket.close()
            except Exception:
                pass

    async def disconnect(self, room_id: str, websocket: WebSocket):

        try:
            async with self._get_lock(room_id):
                if room_id not in self.active_connections:
                    return

                self.active_connections[room_id] = [
                    c for c in self.active_connections[room_id] 
                    if c["socket"] != websocket
                ]
                if not self.active_connections[room_id]:
                    self.active_connections.pop(room_id, None)
                    self.members.pop(room_id, None)
                    self._locks.pop(room_id, None)
        except Exception:
            logger.exception("Error during websocket disconnect")

        try:
            await websocket.close()
        except Exception:
            pass

    async def _safe_send(self, socket: WebSocket, data: str) -> bool:
        try:
            await socket.send_text(data)
            return True
        except Exception:
            return False

    async def broadcast_code(self, room_id: str, code: str, sender_socket: WebSocket):
        """Take in the whole text from a page that sends it that way."""
        shared = self.shared.get(room_id)
        update = None
        if shared:
            update = shared.replace(code)
            code = shared.text
        self.set_code(room_id, code)
        await self._tell_others(room_id, sender_socket, code, update)
        await self._start_again_if_bulky(room_id)

    async def apply_edit(self, room_id: str, sender_socket: WebSocket, sync: Any, encoded: Any):
        """Take in a change from a page that sends only those."""
        shared = self.shared.get(room_id)
        conn = self._connection(room_id, sender_socket)
        if not shared or not conn or conn["sync"] is None or conn["sync"] != sync:
            return  # made before our last SYNC reached the page, which then dropped it
        try:
            update = base64.b64decode(encoded, validate=True)
        except (TypeError, ValueError):
            update = b""
        if not shared.apply(update):
            await self.send_sync(room_id, sender_socket, reset=True)
            return
        code = RoomService.clean_code(shared.text)
        if code != self.get_code(room_id):
            self.set_code(room_id, code)
        await self._tell_others(room_id, sender_socket, code, update)
        await self._start_again_if_bulky(room_id)

    def share(self, room_id: str, code: str):
        """From now on the room can take in changes. Code is what it holds now."""
        if room_id not in self.shared:
            self.shared[room_id] = SharedText(code)
            self.latest_code.setdefault(room_id, code)

    async def send_sync(self, room_id: str, websocket: WebSocket, reset: bool = False):
        """Everything a page needs to take part. With reset it must drop its own copy."""
        shared = self.shared.get(room_id)
        conn = self._connection(room_id, websocket)
        if not shared or not conn:
            return
        conn["sync"] += 1
        await self._safe_send(websocket, json.dumps({
            "type": "SYNC",
            "doc": shared.id,
            "sync": conn["sync"],
            "reset": reset,
            "update": base64.b64encode(shared.state()).decode()
        }))

    def _connection(self, room_id: str, websocket: WebSocket) -> Optional[Dict[str, Any]]:
        return next((c for c in self.active_connections.get(room_id, []) if c["socket"] == websocket), None)

    async def _start_again_if_bulky(self, room_id: str):
        shared = self.shared.get(room_id)
        if not shared or not shared.is_bulky():
            return
        self.shared[room_id] = SharedText(shared.text)
        for conn in list(self.active_connections.get(room_id, [])):
            if conn["sync"] is not None:
                await self.send_sync(room_id, conn["socket"], reset=True)

    async def _tell_others(self, room_id: str, sender_socket: WebSocket, code: str, update: Optional[bytes]):
        try:
            async with self._get_lock(room_id):
                if room_id not in self.active_connections:
                    return

                connections = list(self.active_connections[room_id])
                sender = next((c["username"] for c in connections if c["socket"] == sender_socket), "Unknown")
        except Exception:
            logger.exception("Failed to prepare broadcast")
            return

        whole = change = None  # each is only made if someone needs it
        dead_sockets = []
        for conn in connections:
            socket = conn["socket"]
            if socket == sender_socket:
                continue

            if conn["sync"] is None:
                whole = whole or json.dumps({"type": "CODE_UPDATE", "code": code, "sender": sender})
                message = whole
            elif update is not None:
                change = change or json.dumps({
                    "type": "EDIT", "update": base64.b64encode(update).decode(), "sender": sender
                })
                message = change
            else:
                continue  # gets a SYNC in a moment
            if not await self._safe_send(socket, message):
                dead_sockets.append(socket)

        if dead_sockets:
            await self.remove_dead_sockets(room_id, dead_sockets)

    async def set_typing(self, room_id: str, sender_socket: WebSocket, typing: bool) -> bool:
        """Returns whether it changed. Pages send this with every keystroke."""
        async with self._get_lock(room_id):
            for conn in self.active_connections.get(room_id, []):
                if conn["socket"] == sender_socket:
                    changed = conn["typing"] != typing
                    conn["typing"] = typing
                    return changed
        return False

    async def remove_dead_sockets(self, room_id: str, dead_sockets: list):
        try:
            async with self._get_lock(room_id):
                if room_id not in self.active_connections:
                    return

                self.active_connections[room_id] = [
                    c for c in self.active_connections[room_id]
                    if c["socket"] not in dead_sockets
                ]

                if not self.active_connections[room_id]:
                    self.active_connections.pop(room_id, None)
                    self.members.pop(room_id, None)
                    self._locks.pop(room_id, None)
        except Exception:
            logger.exception("Failed to remove dead sockets")

manager_instance = ConnectionManager()

def get_manager() -> ConnectionManager:
    return manager_instance