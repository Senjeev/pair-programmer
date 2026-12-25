import asyncio
import json
import logging
from fastapi import APIRouter, WebSocket, Depends

from app.services.websocket_manager import ConnectionManager, get_manager
from app.services.room_service import RoomService

router = APIRouter()
logger = logging.getLogger(__name__)

@router.websocket("/ws/{room_id}/{username}")
async def websocket_endpoint(
    websocket: WebSocket, 
    room_id: str, 
    username: str, 
    manager: ConnectionManager = Depends(get_manager) 
):
    try:
        await manager.connect(room_id, websocket, username)
    except Exception:
        logger.exception(f"Failed to connect websocket for {username}")
        await websocket.close()
        return

    try:

        async with manager.db_lock(room_id):
            saved_code = await asyncio.to_thread(
                RoomService.mark_user_online, room_id, username
            )

        # The live copy wins even when empty: someone may have cleared the editor.
        live_code = manager.get_code(room_id)
        code = saved_code if live_code is None else live_code
        if code or live_code is not None:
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

                if msg_type == "CODE_UPDATE":
                    code = data.get("code", "")
                    if isinstance(code, str):  # this gets saved to a text column
                        await manager.broadcast_code(room_id, RoomService.clean_code(code), websocket)

                elif msg_type == "TYPING_UPDATE":
                    await manager.broadcast_typing(room_id, websocket, data.get("typing", False))
                    await RoomService.send_user_list(room_id, manager)
                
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
