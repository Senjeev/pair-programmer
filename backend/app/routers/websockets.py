import asyncio
import json
import logging
from fastapi import APIRouter, WebSocket, Depends
from starlette.websockets import WebSocketState

from app.core.database import SessionLocal
from app.services.websocket_manager import ConnectionManager, get_manager
from app.services.room_service import RoomService

router = APIRouter()
logger = logging.getLogger(__name__)

KEY_TIMEOUT_SECONDS = 10
MAX_JOIN_LENGTH = 1024
INVALID_LINK_CODE = 4404
ROOM_FULL_CODE = 4403


def _may_enter(room_id: str, key) -> bool:
    with SessionLocal() as db:
        return RoomService.may_enter(db, room_id, key)


async def _check_access(websocket: WebSocket, room_id: str) -> bool:
    """Old rooms pass at once. Others must send the key as the first message."""
    if await asyncio.to_thread(_may_enter, room_id, None):
        return True
    try:
        message = await asyncio.wait_for(websocket.receive(), KEY_TIMEOUT_SECONDS)
        text = message["text"]
        if len(text) > MAX_JOIN_LENGTH:  # anyone can send this, so do not parse it
            return False
        data = json.loads(text)
        key = data["key"] if data["type"] == "JOIN" else None
    except (asyncio.TimeoutError, KeyError, TypeError, ValueError, RecursionError):
        return False  # not logged: the message may hold a key
    return await asyncio.to_thread(_may_enter, room_id, key)


async def _refuse(websocket: WebSocket, code: int):
    if websocket.client_state != WebSocketState.CONNECTED:
        return
    # Render does not pass our close code on: the page only sees a break, 20 seconds
    # later. Pages from before this message would take it for being let in.
    if "refusals" in websocket.query_params:
        await websocket.send_json({"type": "REFUSED", "code": code})
    await websocket.close(code=code)


@router.websocket("/ws/{room_id}/{username:path}")  # a name may contain a slash
async def websocket_endpoint(
    websocket: WebSocket, 
    room_id: str, 
    username: str, 
    manager: ConnectionManager = Depends(get_manager) 
):
    try:
        await websocket.accept()
        if not await _check_access(websocket, room_id):
            await _refuse(websocket, INVALID_LINK_CODE)
            return
        # Before connecting: someone who is refused must not receive any code.
        async with manager.db_lock(room_id):
            connected = {u["username"] for u in RoomService.active_user_objs(manager, room_id)}
            has_seat = await asyncio.to_thread(RoomService.enter_room, room_id, username, connected)
        if not has_seat:
            await _refuse(websocket, ROOM_FULL_CODE)
            return
        # Pages that send only their changes say so. The others send the whole text.
        sync = "sync" in websocket.query_params
        await manager.connect(room_id, websocket, username, sync)
    except Exception:
        logger.exception(f"Failed to connect websocket for {username}")
        await websocket.close()
        return

    try:

        async with manager.db_lock(room_id):
            saved_code = await asyncio.to_thread(RoomService.read_code, room_id)

        # The live copy wins even when empty: someone may have cleared the editor.
        live_code = manager.get_code(room_id)
        code = saved_code if live_code is None else live_code
        if sync:
            manager.share(room_id, code)
            await manager.send_sync(room_id, websocket)
        elif code or live_code is not None:
            await websocket.send_json({
                "type": "CODE_UPDATE",
                "code": code,
                "sender": "System"
            })

        await RoomService.send_user_list(room_id, manager)

        # 4. Message Loop
        while True:
            try:
                # Not receive_text(): that stops reading after a failed send, which
                # would drop edits a leaving client had already sent.
                message = await websocket.receive()
                if message["type"] == "websocket.disconnect":
                    break
                data = json.loads(message["text"])
                msg_type = data.get("type")

                if msg_type == "LEAVE":
                    # Pages say this before they close: the close itself can arrive
                    # many seconds later, and until then the name stays taken.
                    break

                if msg_type == "CODE_UPDATE":
                    code = data.get("code", "")
                    if isinstance(code, str):  # this gets saved to a text column
                        code = RoomService.clean_code(code)
                        kept = await RoomService.refused_code(room_id, code, manager)
                        if kept is None:
                            await manager.broadcast_code(room_id, code, websocket)
                        else:
                            # Pages refuse this themselves. For old ones: show what is saved.
                            await websocket.send_json({"type": "CODE_UPDATE", "code": kept, "sender": "System"})

                elif msg_type == "EDIT":
                    await manager.apply_edit(room_id, websocket, data.get("sync"), data.get("update"))

                elif msg_type == "TYPING_UPDATE":
                    # No database here: the sender's next edits wait behind this.
                    if await manager.set_typing(room_id, websocket, bool(data.get("typing", False))):
                        await RoomService.send_user_list(room_id, manager, use_known_members=True)
                
                elif msg_type == "USER_UPDATE":
                     await RoomService.send_user_list(room_id, manager)

            except Exception:
                logger.exception(f"Error in websocket loop for {username}")
                break

    finally:
        await manager.disconnect(room_id, websocket)
        await RoomService.save_live_code(room_id, manager)
        try:
            async with manager.db_lock(room_id):
                await asyncio.to_thread(RoomService.mark_user_offline, room_id, username)
        except Exception:
            logger.exception(f"Error marking user {username} offline")
        await RoomService.send_user_list(room_id, manager)
