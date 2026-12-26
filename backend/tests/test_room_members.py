"""A returning member keeps one seat, and only a live connection blocks a name."""
import time
import uuid

import pytest
from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app
from app.models.room import Room


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def add_room(members, limit=3):
    """An old room (no key) with these (name, stored online flag) members, just seen."""
    room_id = f"room-{uuid.uuid4().hex}"
    users = [{"username": name, "online": online, "seen": time.time()} for name, online in members]
    with SessionLocal() as db:
        db.add(Room(id=room_id, code="kept", users=users, limit=limit))
        db.commit()
    return room_id


def join(client, room_id, username):
    return client.get(f"/rooms/{room_id}", params={"username": username}).status_code


def stored_names(room_id):
    with SessionLocal() as db:
        return [u["username"] for u in db.query(Room).filter(Room.id == room_id).one().users]


@pytest.mark.parametrize("name", ["Ann", "ann"])
def test_rejoining_does_not_take_another_seat(client, name):
    room_id = add_room([(name, False)])
    assert [join(client, room_id, name) for _ in range(2)] == [200, 200]
    assert stored_names(room_id) == [name]
    assert join(client, room_id, "bob") == 200


@pytest.mark.parametrize("name", ["Ann", "ann"])
def test_a_stuck_online_flag_does_not_lock_a_member_out(client, name):
    room_id = add_room([(name, True)])
    assert join(client, room_id, name) == 200


@pytest.mark.parametrize("name", ["Ann", "ann"])
def test_a_connected_name_is_refused(client, name):
    room_id = add_room([(name, False)])
    with client.websocket_connect(f"/ws/{room_id}/{name}") as ws:
        ws.receive_json()
        ws.receive_json()
        assert join(client, room_id, name) == 409
        assert join(client, room_id, "bob") == 200
    assert stored_names(room_id) == [name, "bob"]


def test_names_that_differ_only_in_capitals_are_two_members(client):
    room_id = add_room([("ann", False)])
    assert join(client, room_id, "Ann") == 200
    assert stored_names(room_id) == ["ann", "Ann"]


def test_repeats_of_one_name_give_their_seats_back(client):
    room_id = add_room([("Ann", False), ("cat", False), ("Ann", True)])
    assert join(client, room_id, "bob") == 200
    assert stored_names(room_id) == ["Ann", "cat", "bob"]
    with SessionLocal() as db:
        assert db.query(Room).filter(Room.id == room_id).one().code == "kept"


def test_a_full_room_still_refuses_newcomers_but_not_members(client):
    room_id = add_room([("Ann", False), ("cat", False)], limit=2)
    assert join(client, room_id, "bob") == 403
    assert join(client, room_id, "Ann") == 200


def test_a_wrong_key_does_not_reveal_who_is_connected(client):
    room = client.post("/rooms", params={"username": "ann", "limit": 3}).json()
    url, room_id, key = f"/rooms/{room['roomId']}", room["roomId"], room["key"]
    with client.websocket_connect(f"/ws/{room_id}/ann") as ws:
        ws.send_json({"type": "JOIN", "key": key})
        ws.receive_json()
        for given, status in ((key, 409), ("wrong", 404)):
            res = client.get(url, params={"username": "ann"}, headers={"X-Room-Key": given})
            assert res.status_code == status
