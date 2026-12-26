"""Access to rooms: a protected room opens only with its key."""
import hashlib
import json
import uuid
from contextlib import ExitStack

import pytest
from starlette.websockets import WebSocketDisconnect

from app.core.database import SessionLocal, engine
from app.models.room import Room
from app.services.room_service import RoomService
from app.services.websocket_manager import manager_instance
from tests.test_live_rooms import client, create, eventually, room_id, stored  # noqa: F401

NOT_FOUND = (404, {"detail": "Room not found"})
CALLS = ["join", "save", "limit"]


def new_room(client, username="ann", limit=5):
    res = client.post("/rooms", params={"username": username, "limit": limit})
    assert res.status_code == 200, res.text
    return res.json()["roomId"], res.json()["key"]


def call(client, name, room_id, key=None):
    headers = {} if key is None else {"X-Room-Key": key}
    if name == "join":
        return client.get(f"/rooms/{room_id}", params={"username": "ben"}, headers=headers)
    if name == "save":
        body = {"roomId": room_id, "username": "ben", "code": "from ben"}
        return client.post("/rooms/save", json=body, headers=headers)
    return client.patch(f"/rooms/{room_id}/limit", params={"new_limit": 9}, headers=headers)


def snapshot(room_id):
    with SessionLocal() as db:
        room = db.query(Room).filter(Room.id == room_id).first()
        return room and (room.code, room.users, room.limit)


def room_count():
    with SessionLocal() as db:
        return db.query(Room).count()


def join_message(key):
    return json.dumps({"type": "JOIN", "key": key})


def test_create_returns_a_key_and_stores_only_its_hash(client):
    from app.models.room import RoomKey

    first_id, key = new_room(client)
    second_id, other_key = new_room(client)
    assert first_id != second_id and key != other_key
    with SessionLocal() as db:
        stored_hash = db.query(RoomKey).filter(RoomKey.room_id == first_id).one().key_hash
    assert len(stored_hash) == 64 and stored_hash != key
    assert stored_hash == hashlib.sha256(key.encode()).hexdigest()


@pytest.mark.parametrize("name", CALLS)
def test_http_refusals_all_look_the_same(client, name):
    room, key = new_room(client)
    missing = f"missing-{uuid.uuid4().hex}"
    before = snapshot(room)

    attempts = [(room, None), (room, ""), (room, "wrong"), (room, key + "x"),
                (missing, None), (missing, key)]
    for target, given in attempts:
        res = call(client, name, target, given)
        assert (res.status_code, res.json()) == NOT_FOUND, (target == room, given)
    assert snapshot(room) == before
    assert snapshot(missing) is None


@pytest.mark.parametrize("name", CALLS)
def test_right_key_is_accepted_and_never_sent_back(client, name):
    room, key = new_room(client)
    res = call(client, name, room, key)
    assert res.status_code == 200, res.text
    assert key not in res.text


def test_create_with_a_room_id_is_refused_whether_or_not_it_exists(client, room_id):
    create(client, room_id, "ann")
    unused = f"unused-{uuid.uuid4().hex}"
    count = room_count()

    for target in (room_id, unused):
        res = client.post("/rooms", params={"username": "eve", "roomId": target, "limit": 5})
        assert res.status_code == 400
        assert res.json() == {"detail": "This page is out of date. Reload it to create a room."}
    assert room_count() == count


def test_no_room_is_left_behind_when_its_key_cannot_be_stored(client, monkeypatch):
    monkeypatch.setattr(RoomService, "hash_key", staticmethod(lambda key: None))
    count = room_count()
    res = client.post("/rooms", params={"username": "ann", "limit": 5})
    assert res.status_code == 500
    assert room_count() == count


BAD_FIRST_MESSAGES = {
    "wrong key": join_message("wrong"),
    "null key": join_message(None),
    "no key": json.dumps({"type": "JOIN"}),
    "number as key": join_message(7),
    "a list": "[]",
    "broken JSON": "{",
    "half an emoji pair": join_message("\ud800"),
    "code before joining": json.dumps({"type": "CODE_UPDATE", "code": "intruder"}),
    "binary": b"\x00",
}


@pytest.mark.parametrize("exists", [True, False], ids=["protected room", "missing room"])
@pytest.mark.parametrize("first", list(BAD_FIRST_MESSAGES.values()), ids=list(BAD_FIRST_MESSAGES))
def test_socket_refuses(client, room_id, exists, first):
    room = new_room(client)[0] if exists else room_id
    before = snapshot(room)

    with client.websocket_connect(f"/ws/{room}/eve") as ws:
        ws.send_bytes(first) if isinstance(first, bytes) else ws.send_text(first)
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert (closed.value.code, closed.value.reason) == (4404, "")
    assert snapshot(room) == before
    assert manager_instance.get_code(room) is None
    assert room not in manager_instance.active_connections


def test_socket_refuses_an_oversized_first_message(client):
    """Strangers must not be able to make the server parse megabytes."""
    room, key = new_room(client)
    with client.websocket_connect(f"/ws/{room}/eve") as ws:
        ws.send_json({"type": "JOIN", "key": key, "padding": "x" * 2000})
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 4404


@pytest.mark.parametrize("exists", [True, False], ids=["protected room", "missing room"])
def test_silent_socket_is_closed_after_the_timeout(client, room_id, monkeypatch, exists):
    from app.routers import websockets

    monkeypatch.setattr(websockets, "KEY_TIMEOUT_SECONDS", 0.2)
    room = new_room(client)[0] if exists else room_id
    with client.websocket_connect(f"/ws/{room}/eve") as ws:
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 4404


@pytest.mark.parametrize("exists", [True, False], ids=["protected room", "missing room"])
def test_pages_that_ask_get_the_reason_as_a_message(client, room_id, exists):
    room = new_room(client)[0] if exists else room_id
    with client.websocket_connect(f"/ws/{room}/eve?refusals=1") as ws:
        ws.send_text(join_message("wrong"))
        assert ws.receive_json() == {"type": "REFUSED", "code": 4404}
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 4404


def test_waiting_socket_is_outside_the_room_until_it_sends_the_key(client):
    room, key = new_room(client)
    with client.websocket_connect(f"/ws/{room}/ann") as ann:
        ann.send_text(join_message(key))
        ann.receive_json()
        with client.websocket_connect(f"/ws/{room}/ben") as ben:
            ann.send_json({"type": "CODE_UPDATE", "code": "members only"})
            ann.send_json({"type": "USER_UPDATE"})
            assert [u["username"] for u in ann.receive_json()["users"]] == ["ann"]

            ben.send_text(join_message(key))
            # The first thing ben gets: nothing was sent to him while he waited.
            assert ben.receive_json() == {
                "type": "CODE_UPDATE", "code": "members only", "sender": "System"}
            assert {u["username"] for u in ben.receive_json()["users"]} == {"ann", "ben"}
            assert {u["username"] for u in ann.receive_json()["users"]} == {"ann", "ben"}


def test_sockets_hold_no_database_connections_while_waiting_or_joined(client, monkeypatch):
    rooms = [new_room(client) for _ in range(3)]
    checks = []
    may_enter = RoomService.may_enter

    def counted(*args):
        result = may_enter(*args)
        checks.append(result)
        return result

    monkeypatch.setattr(RoomService, "may_enter", staticmethod(counted))
    with ExitStack() as sockets:
        waiting = [sockets.enter_context(client.websocket_connect(f"/ws/{room}/ann"))
                   for room, _ in rooms]
        eventually(lambda: len(checks) == 3 and engine.pool.checkedout() == 0, timeout=3)

        for ws, (_, key) in zip(waiting, rooms):
            ws.send_text(join_message(key))
            ws.receive_json()
        eventually(lambda: engine.pool.checkedout() == 0, timeout=3)


@pytest.mark.parametrize("name", CALLS)
def test_old_room_needs_no_key(client, room_id, name):
    create(client, room_id, "ann")
    assert call(client, name, room_id).status_code == 200


def test_old_room_socket_needs_no_key(client, room_id):
    create(client, room_id, "ann")
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        ann.receive_json()  # joined without sending anything, as old pages do
        ann.send_text(join_message(None))  # what new pages send; ignored here
        ann.send_json({"type": "CODE_UPDATE", "code": "old room"})
        eventually(lambda: stored(room_id)[0] == "old room")
