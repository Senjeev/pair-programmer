import logging
from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Response
from sqlalchemy.orm import Session
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.core.database import get_db
from app.models.room import Room
from app.schemas.schemas import CreateRoomResponse, RoomResponse, SaveRequest
from app.services.rate_limit import room_limit, visitor
from app.services.room_service import MAX_NAME_LENGTH, RoomService
from app.services.websocket_manager import ConnectionManager, get_manager
router = APIRouter()
logger = logging.getLogger(__name__)

@router.post("/rooms", response_model=CreateRoomResponse)
def create_room(
    response: Response,
    username: str = Query(..., max_length=MAX_NAME_LENGTH),
    roomId: Optional[str] = Query(None),
    limit: int = Query(..., ge=1, le=10),
    origin: Optional[str] = Header(None),
    cf_connecting_ip: Optional[str] = Header(None),
    db: Session = Depends(get_db)
):
    # Only old pages choose the ID. Refused whether or not that room exists.
    if roomId is not None:
        raise HTTPException(400, "This page is out of date. Reload it to create a room.")
    # The CORS rules only hide the answer from other websites. The room would exist.
    if origin is not None and not settings.allows_origin(origin):
        raise HTTPException(403, "This website may not create rooms.")
    who = visitor(cf_connecting_ip)
    if who is not None:
        left = room_limit.take(who, settings.ROOMS_PER_HOUR)
        if left is None:
            raise HTTPException(429, "Too many new rooms from this network. Try again later.")
        response.headers["RateLimit-Remaining"] = str(left)
    try:
        room, key = RoomService.create_room(db, username, limit)
        return CreateRoomResponse(
            roomId=room.id,
            users=room.users or [],
            limit=room.limit,
            key=key
        )
    except SQLAlchemyError:
        db.rollback()
        logger.exception("SQLAlchemy error while creating room")
        raise HTTPException(500, "Database error")
    except Exception:
        logger.exception("Unexpected error in creating room")
        raise HTTPException(500, "Unexpected server error")


@router.get("/rooms/{room_id}", response_model=RoomResponse)
def get_room(
    room_id: str,
    username: str = Query(...),
    x_room_key: Optional[str] = Header(None),
    db: Session = Depends(get_db),
    manager: ConnectionManager = Depends(get_manager)
):
    try:
        RoomService.require_access(db, room_id, x_room_key)
        room = RoomService.join_room(db, room_id, username, manager)

        return RoomResponse(
            roomId=room.id,
            users=room.users or [],
            limit=room.limit
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception("Unexpected error in joining room")
        raise HTTPException(500, "Unexpected server error")


@router.post("/rooms/save")
def save_code(
    payload: SaveRequest,
    x_room_key: Optional[str] = Header(None),
    db: Session = Depends(get_db),
    manager: ConnectionManager = Depends(get_manager)
):
    try:
        RoomService.require_access(db, payload.roomId, x_room_key)
        room = db.query(Room).filter(Room.id == payload.roomId).first()
        if not room:
            raise HTTPException(404, "Room not found")
        
        code = RoomService.clean_code(payload.code)
        if payload.roomId in manager.shared:
            # The page's copy may lack what others typed a moment ago.
            code = manager.get_code(payload.roomId) or ""
        if (room.code or "").strip() == code.strip():
            raise HTTPException(304, "No changes")
        if RoomService.is_too_long(code, room.code or ""):
            raise HTTPException(413, "The code is too long")

        room.code = code
        room.name = payload.username
        db.commit()
        return {"message": "Code saved successfully"}

    except SQLAlchemyError:
        db.rollback()
        logger.exception("SQLAlchemy error in save code")
        raise HTTPException(500, "Failed to save code")
    except HTTPException:
        raise
    except Exception:
        logger.exception("Unexpected error while saving code")
        raise HTTPException(500, "Unexpected server error")

@router.patch("/rooms/{room_id}/limit")
def update_room_limit(
    room_id: str,
    background: BackgroundTasks,
    new_limit: int = Query(..., ge=1, le=10),
    x_room_key: Optional[str] = Header(None),
    db: Session = Depends(get_db),
    manager: ConnectionManager = Depends(get_manager)
):
    try:
        RoomService.require_access(db, room_id, x_room_key)
        room = db.query(Room).filter(Room.id == room_id).first()
        if not room:
            raise HTTPException(404, "Room not found")

        if new_limit <= room.limit:
            raise HTTPException(400, "New limit cannot be lower than current limit")
        room.limit = new_limit
        db.commit()
        db.refresh(room)
        background.add_task(RoomService.send_user_list, room_id, manager)  # tells the others
        return {"message": "Room limit updated", "limit": new_limit}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Error updating limit")
        raise HTTPException(500, "Failed to update limit")