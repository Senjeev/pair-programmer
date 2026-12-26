import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import PREVIEW_ORIGIN, settings
from app.core.database import engine, Base
from app.routers import rooms, autocomplete, websockets
from app.services.room_service import RoomService
from app.services.websocket_manager import manager_instance
import logging

logger = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        Base.metadata.create_all(bind=engine)
        logger.info("Tables created successfully.")
    except Exception:
        logger.exception("Error creating tables")

    autosave = asyncio.create_task(RoomService.autosave_loop(manager_instance))
    yield
    autosave.cancel()
    await asyncio.gather(autosave, return_exceptions=True)
    await RoomService.save_all_live_code(manager_instance)


app = FastAPI(title="Pair Programming App", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_origin_regex=PREVIEW_ORIGIN,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(rooms.router)
app.include_router(autocomplete.router)
app.include_router(websockets.router)
