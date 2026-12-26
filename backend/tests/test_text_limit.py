"""A room holds a limited amount of text. Rooms that are longer already can only shrink."""
import pytest

from app.core.database import SessionLocal
from app.models.room import Room
from app.services.websocket_manager import manager_instance
from tests.test_live_rooms import client, create, eventually, room_id, stored  # noqa: F401

LIMIT = 100_000


def put(room_id, code):
    with SessionLocal() as db:
        db.query(Room).filter(Room.id == room_id).update({Room.code: code})
        db.commit()


def next_code(ws):
    while True:
        msg = ws.receive_json()
        if msg["type"] == "CODE_UPDATE":
            return msg


def save(client, room_id, code):
    return client.post("/rooms/save", json={"roomId": room_id, "username": "ann", "code": code}).status_code


@pytest.mark.parametrize("full", [
    "x" * LIMIT,
    "x\r\n" * (LIMIT // 2),  # a line end is one character, also from Windows
    "😀" * LIMIT,
])
def test_a_full_room_is_fine_and_one_more_is_not(client, room_id, full):
    create(client, room_id, "ann")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann, client.websocket_connect(f"/ws/{room_id}/ben") as ben:
        ann.send_json({"type": "CODE_UPDATE", "code": full})
        assert next_code(ben)["code"] == full

        ann.send_json({"type": "CODE_UPDATE", "code": full + "x"})
        assert next_code(ann) == {"type": "CODE_UPDATE", "code": full, "sender": "System"}
        assert manager_instance.get_code(room_id) == full

        ann.send_json({"type": "CODE_UPDATE", "code": "short again"})
        assert next_code(ben)["code"] == "short again"  # ben never saw the refused text
        eventually(lambda: stored(room_id)[0] == "short again")


def test_refused_text_returns_what_is_saved_when_nobody_has_edited_yet(client, room_id):
    create(client, room_id, "ann")
    put(room_id, "saved earlier")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        assert next_code(ann)["code"] == "saved earlier"
        ann.send_json({"type": "CODE_UPDATE", "code": "x" * (LIMIT + 1)})
        assert next_code(ann)["code"] == "saved earlier"
        assert room_id not in manager_instance.unsaved
    assert stored(room_id)[0] == "saved earlier"


def test_a_longer_room_opens_and_can_only_shrink(client, room_id):
    create(client, room_id, "ann")
    old = "x" * 150_000
    put(room_id, old)
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann, client.websocket_connect(f"/ws/{room_id}/ben") as ben:
        assert next_code(ann)["code"] == old
        assert next_code(ben)["code"] == old
        ann.send_json({"type": "CODE_UPDATE", "code": old + "y"})
        assert next_code(ann)["code"] == old
        for code in ("y" * 150_000, "y" * 120_000):
            ann.send_json({"type": "CODE_UPDATE", "code": code})
            assert next_code(ben)["code"] == code
        ann.send_json({"type": "CODE_UPDATE", "code": "y" * 120_001})
        assert next_code(ann)["code"] == "y" * 120_000


def test_saving_by_hand_has_the_same_limit(client, room_id):
    create(client, room_id, "ann")
    assert save(client, room_id, "x" * LIMIT) == 200
    assert save(client, room_id, "x" * (LIMIT + 1)) == 413
    assert stored(room_id)[0] == "x" * LIMIT
    put(room_id, "x" * 150_000)
    assert save(client, room_id, "x" * 150_001) == 413
    assert save(client, room_id, "x" * 140_000) == 200
