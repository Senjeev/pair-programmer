"""Seats: who holds one, when it is given to someone new, and what the others hear."""
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from starlette.websockets import WebSocketDisconnect

from app.core.database import SessionLocal
from app.models.room import Room
from tests.test_live_rooms import client, eventually, room_id  # noqa: F401

FULL = 4403


def add_room(room_id, members, limit):
    """members: {name: seconds since last seen, or None for an entry from before}"""
    users = []
    for name, ago in members.items():
        users.append({"username": name, "online": False} | ({} if ago is None else {"seen": time.time() - ago}))
    with SessionLocal() as db:
        db.add(Room(id=room_id, code="kept", users=users, limit=limit))
        db.commit()


def names(room_id):
    with SessionLocal() as db:
        return [u["username"] for u in db.query(Room).filter(Room.id == room_id).one().users]


def join(client, room_id, name):
    return client.get(f"/rooms/{room_id}", params={"username": name}).status_code


def enter(client, room_id, name):
    """Over the live connection. Returns None when let in, else the close code."""
    try:
        with client.websocket_connect(f"/ws/{room_id}/{name}") as ws:
            ws.receive_json()
        return None
    except WebSocketDisconnect as e:
        return e.code


def next_list(ws):
    while True:
        msg = ws.receive_json()
        if msg["type"] == "USER_UPDATE":
            return msg


WAYS = [(join, 200, 403), (enter, None, FULL)]


@pytest.mark.parametrize("way,let_in,refused", WAYS)
def test_a_newcomer_gets_the_seat_of_who_is_gone_longest(client, room_id, way, let_in, refused):
    add_room(room_id, {"ann": 300, "ben": 9000, "cat": 500}, limit=3)
    assert way(client, room_id, "dan") == let_in
    assert names(room_id) == ["ann", "cat", "dan"]
    with SessionLocal() as db:
        assert db.query(Room).filter(Room.id == room_id).one().code == "kept"


@pytest.mark.parametrize("way,let_in,refused", WAYS)
def test_entries_from_before_go_first(client, room_id, way, let_in, refused):
    add_room(room_id, {"ann": 9000, "ben": None}, limit=2)
    assert way(client, room_id, "dan") == let_in
    assert names(room_id) == ["ann", "dan"]


@pytest.mark.parametrize("way,let_in,refused", WAYS)
def test_a_seat_is_kept_for_two_minutes(client, room_id, way, let_in, refused):
    add_room(room_id, {"ann": 110, "ben": 60}, limit=2)
    assert way(client, room_id, "dan") == refused
    assert names(room_id) == ["ann", "ben"]
    assert way(client, room_id, "ann") == let_in  # her own seat


@pytest.mark.parametrize("way,let_in,refused", WAYS)
def test_nobody_loses_a_seat_while_there_is_an_open_one(client, room_id, way, let_in, refused):
    add_room(room_id, {"ann": 9000}, limit=2)
    assert way(client, room_id, "dan") == let_in
    assert names(room_id) == ["ann", "dan"]


@pytest.mark.parametrize("way,let_in,refused", WAYS)
def test_who_is_here_keeps_the_seat(client, room_id, way, let_in, refused):
    add_room(room_id, {"ann": 9000}, limit=1)
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        next_list(ann)
        with SessionLocal() as db:  # connected for hours
            room = db.query(Room).filter(Room.id == room_id).one()
            room.users = [{"username": "ann", "online": True, "seen": time.time() - 9000}]
            db.commit()
        assert way(client, room_id, "dan") == refused
        assert names(room_id) == ["ann"]
        # A reconnect while the old connection still hangs.
        assert enter(client, room_id, "ann") is None


def test_leaving_starts_the_two_minutes(client, room_id):
    add_room(room_id, {"ann": 9000}, limit=1)
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        next_list(ann)
        ann.send_json({"type": "LEAVE"})

        def gone():
            with SessionLocal() as db:
                return db.query(Room).filter(Room.id == room_id).one().users[0]["online"] is False
        eventually(gone)
        assert join(client, room_id, "dan") == 403


def test_a_refused_newcomer_sees_and_changes_nothing(client, room_id):
    add_room(room_id, {"ann": 9000}, limit=1)
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        next_list(ann)
        with pytest.raises(WebSocketDisconnect) as refused:
            with client.websocket_connect(f"/ws/{room_id}/dan") as dan:
                dan.receive_json()  # nothing but the close
        assert refused.value.code == FULL
        ann.send_json({"type": "USER_UPDATE"})
        assert [u["username"] for u in next_list(ann)["users"]] == ["ann"]


def test_the_reason_comes_as_a_message(client, room_id):
    """The host does not pass on the server's close code."""
    add_room(room_id, {"ann": 1}, limit=1)
    with client.websocket_connect(f"/ws/{room_id}/dan?refusals=1") as dan:
        assert dan.receive_json() == {"type": "REFUSED", "code": FULL}
        with pytest.raises(WebSocketDisconnect) as closed:
            dan.receive_json()
    assert closed.value.code == FULL
    with client.websocket_connect(f"/ws/{room_id}/ann?refusals=1") as ann:
        assert ann.receive_json()["type"] == "CODE_UPDATE"


def test_a_room_over_its_limit_from_before_does_not_let_more_in(client, room_id):
    add_room(room_id, {"ann": 60, "ben": 60, "cat": 9000}, limit=2)
    assert join(client, room_id, "dan") == 403
    assert names(room_id) == ["ann", "ben", "cat"]


def test_added_seats_reach_everyone(client, room_id):
    add_room(room_id, {"ann": None}, limit=2)
    with client.websocket_connect(f"/ws/{room_id}/ann") as ann:
        next_list(ann)  # before ben connects, or he could get her opening list too
        with client.websocket_connect(f"/ws/{room_id}/ben") as ben:
            assert next_list(ben)["limit"] == 2
            next_list(ann)
            assert client.patch(f"/rooms/{room_id}/limit", params={"new_limit": 4}).status_code == 200
            assert next_list(ann)["limit"] == 4
            assert next_list(ben)["limit"] == 4
            ann.send_json({"type": "TYPING_UPDATE", "typing": True})  # from memory
            assert next_list(ben)["limit"] == 4


def test_names_have_a_limit(client, room_id):
    def create(name):
        return client.post("/rooms", params={"username": name, "limit": 2}).status_code

    assert (create("n" * 50), create("n" * 51)) == (200, 422)
    add_room(room_id, {"o" * 80: 9000}, limit=5)
    assert join(client, room_id, "n" * 50) == 200
    assert join(client, room_id, "n" * 51) == 422
    assert enter(client, room_id, "m" * 51) is not None
    assert join(client, room_id, "o" * 80) == 200  # a member from before
    assert enter(client, room_id, "o" * 80) is None
    assert names(room_id) == ["o" * 80, "n" * 50]


def test_a_name_with_a_slash_works(client, room_id):
    add_room(room_id, {}, limit=2)
    assert join(client, room_id, "ann/ben") == 200
    with client.websocket_connect(f"/ws/{room_id}/ann%2Fben") as ws:
        assert [u["username"] for u in next_list(ws)["users"]] == ["ann/ben"]


def test_one_free_seat_goes_to_one_of_many(client, room_id):
    add_room(room_id, {"ann": 9000}, limit=1)
    with ThreadPoolExecutor(6) as pool:
        answers = list(pool.map(lambda n: join(client, room_id, f"new{n}"), range(6)))
    if SessionLocal().bind.dialect.name == "postgresql":  # SQLite has no row locks
        assert sorted(answers) == [200] + [403] * 5
    assert len(names(room_id)) == 1
