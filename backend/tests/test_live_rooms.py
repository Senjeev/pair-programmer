"""Regression tests for live rooms: lost code, lost members and pool exhaustion."""
import time
import uuid
from contextlib import ExitStack

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketState

from app.core.database import SessionLocal, engine
from app.main import app
from app.models.room import Room
from app.services.websocket_manager import ConnectionManager


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture
def room_id():
    return f"room-{uuid.uuid4().hex}"


def create(client, room_id, username, limit=5):
    """An old room: the row only, without a key."""
    with SessionLocal() as db:
        db.add(Room(id=room_id, users=[{"username": username, "online": True}], limit=limit))
        db.commit()


def join(client, room_id, username):
    res = client.get(f"/rooms/{room_id}", params={"username": username})
    assert res.status_code == 200


def stored(room_id):
    with SessionLocal() as db:
        room = db.query(Room).filter(Room.id == room_id).one()
        return room.code, {u["username"]: u["online"] for u in room.users}


def eventually(check, timeout=8):
    deadline = time.monotonic() + timeout
    while not check():
        assert time.monotonic() < deadline, "condition not met in time"
        time.sleep(0.05)


def leave(ws, room_id, username):
    """Close and wait for the server to finish: TestClient cancels it on exit."""
    ws.close()
    eventually(lambda: stored(room_id)[1].get(username) is False)


def test_code_is_saved_when_last_user_leaves(client, room_id):
    create(client, room_id, "ann")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ws:
        ws.receive_json()
        ws.send_json({"type": "CODE_UPDATE", "code": "unsaved work"})
        ws.close()
        # Shorter than the autosave interval, so only leaving can have saved it.
        eventually(lambda: stored(room_id)[0] == "unsaved work", timeout=3)

    with client.websocket_connect(f"/ws/{room_id}/ann") as ws:
        assert ws.receive_json()["code"] == "unsaved work"


def test_code_is_autosaved_while_users_are_connected(client, room_id):
    create(client, room_id, "ann")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ws:
        ws.receive_json()
        ws.send_json({"type": "CODE_UPDATE", "code": "still here"})
        eventually(lambda: stored(room_id)[0] == "still here")


def test_cleared_editor_is_saved_and_sent_to_joiners(client, room_id):
    create(client, room_id, "ann")
    client.post("/rooms/save", json={"roomId": room_id, "username": "ann", "code": "old"})
    with client.websocket_connect(f"/ws/{room_id}/ann") as ws:
        assert ws.receive_json()["code"] == "old"
        ws.receive_json()
        ws.send_json({"type": "CODE_UPDATE", "code": ""})
        ws.send_json({"type": "USER_UPDATE"})
        ws.receive_json()  # the reply proves the edit was processed
        with client.websocket_connect(f"/ws/{room_id}/ben") as late:
            assert late.receive_json() == {"type": "CODE_UPDATE", "code": "", "sender": "System"}
        eventually(lambda: stored(room_id)[0] == "")


def test_members_survive_when_the_first_user_leaves_last(client, room_id):
    create(client, room_id, "ann")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        ann.receive_json()
        join(client, room_id, "ben")
        with client.websocket_connect(f"/ws/{room_id}/ben") as ben:
            ben.receive_json()
            leave(ben, room_id, "ben")
        leave(ann, room_id, "ann")
    assert stored(room_id)[1] == {"ann": False, "ben": False}


def test_open_sockets_do_not_hold_database_connections(client, room_id):
    # Three is enough to show a leak without exhausting the pool and hanging.
    with ExitStack() as sockets:
        for i in range(3):
            create(client, f"{room_id}-{i}", "ann")
            ws = sockets.enter_context(client.websocket_connect(f"/ws/{room_id}-{i}/ann"))
            ws.receive_json()
        eventually(lambda: engine.pool.checkedout() == 0, timeout=3)


def test_queued_edits_survive_a_failed_send(client, room_id, monkeypatch):
    """A send that fails because the client is leaving must not drop its last edits."""
    create(client, room_id, "ann")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ws:
        ws.receive_json()

        async def failed_send(self, socket, data):
            socket.application_state = WebSocketState.DISCONNECTED  # as Starlette does
            return False

        monkeypatch.setattr(ConnectionManager, "_safe_send", failed_send)
        ws.send_json({"type": "TYPING_UPDATE", "typing": True})
        ws.send_json({"type": "CODE_UPDATE", "code": "last words"})
        # Checked before closing: TestClient cancels the handler on exit.
        eventually(lambda: stored(room_id)[0] == "last words")


# NUL cannot be stored by PostgreSQL; half an emoji pair cannot be sent or stored.
@pytest.mark.parametrize("bad, cleaned", [("a\x00b", "ab"), ("a\ud800b", "a?b")])
def test_unstorable_characters_do_not_break_the_room(client, room_id, bad, cleaned):
    create(client, room_id, "ann")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        ann.receive_json()
        ann.send_json({"type": "CODE_UPDATE", "code": bad})
        ann.send_json({"type": "USER_UPDATE"})
        ann.receive_json()  # the reply proves the edit was processed
        with client.websocket_connect(f"/ws/{room_id}/ben") as ben:
            assert ben.receive_json()["code"] == cleaned
        eventually(lambda: stored(room_id)[0] == cleaned)


def test_manual_save_accepts_nul(client, room_id):
    create(client, room_id, "ann")
    payload = {"roomId": room_id, "username": "ann", "code": "a\x00b"}
    assert client.post("/rooms/save", json=payload).status_code == 200
    assert stored(room_id)[0] == "ab"
