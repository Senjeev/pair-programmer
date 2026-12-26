from typing import List, Dict, Any, Optional, Set, Tuple
from weakref import WeakValueDictionary
from fastapi import WebSocket
import asyncio
import json
import logging

logger = logging.getLogger(__name__)

class ConnectionManager:
    def __init__(self):
        self.active_connections: Dict[str, List[Dict[str, Any]]] = {}
        self._locks: Dict[str, asyncio.Lock] = {}
        self.latest_code: Dict[str, str] = {}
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

    async def connect(self, room_id: str, websocket: WebSocket, username: str):
        """Add an already accepted socket to the room."""
        try:
            async with self._get_lock(room_id):
                self.active_connections.setdefault(room_id, []).append({
                    "socket": websocket,
                    "username": username,
                    "typing": False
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
        self.set_code(room_id, code)
        try:
            async with self._get_lock(room_id):
                if room_id not in self.active_connections:
                    return
 
                connections = self.active_connections[room_id]
                sender = next((c["username"] for c in connections if c["socket"] == sender_socket), "Unknown")
                sockets = [c["socket"] for c in connections]
        except Exception:
            logger.exception("Failed to prepare broadcast")
            return

        message = json.dumps({"type": "CODE_UPDATE", "code": code, "sender": sender})
        
        dead_sockets = []
        for socket in sockets:
            if socket == sender_socket:
                continue
            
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