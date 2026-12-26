"""Who may create rooms, how many, and which websites may use the server."""
import logging
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.core.config import settings
from app.core.database import SessionLocal
from app.models.room import Room
from app.services.rate_limit import HourlyLimit, room_limit, visitor
from tests.test_live_rooms import client  # noqa: F401

LIVE = "https://pair-programmer-lake.vercel.app"
PREVIEW = "https://pair-programmer-32n1qrgxa-jerrys-projects-9b928b50.vercel.app"
PROJECT = "https://pair-programmer-jerrys-projects-9b928b50.vercel.app"


@pytest.fixture(autouse=True)
def fresh_limit(monkeypatch):
    monkeypatch.setattr(settings, "ROOMS_PER_HOUR", 3)
    room_limit.clear()
    yield
    room_limit.clear()


def new_room(client, address=None, **headers):
    if address is not None:
        headers["CF-Connecting-IP"] = address
    return client.post("/rooms", params={"username": "ann", "limit": 2}, headers=headers)


def rooms_stored():
    with SessionLocal() as db:
        return db.query(Room).count()


def test_the_limit_counts_per_visitor(client):
    answers = [new_room(client, "203.0.113.5") for _ in range(3)]
    assert [(a.status_code, a.headers["RateLimit-Remaining"]) for a in answers] == [(200, "2"), (200, "1"), (200, "0")]

    before = rooms_stored()
    refused = new_room(client, "203.0.113.5")
    assert refused.status_code == 429
    assert "key" not in refused.json()
    assert rooms_stored() == before
    assert new_room(client, "203.0.113.6").status_code == 200


def test_the_default_is_60():
    assert type(settings).model_fields["ROOMS_PER_HOUR"].default == 60


def test_a_faked_address_changes_nothing(client):
    for n in range(3):
        new_room(client, "203.0.113.5", **{"X-Forwarded-For": f"198.51.100.{n}", "True-Client-IP": f"198.51.100.{n}"})
    fake = {"X-Forwarded-For": "198.51.100.9", "True-Client-IP": "198.51.100.9"}
    assert new_room(client, "203.0.113.5", **fake).status_code == 429


@pytest.mark.parametrize("address", [None, "", "not an address", "203.0.113.5, 198.51.100.1"])
def test_without_a_usable_address_nobody_is_locked_out(client, caplog, address):
    with caplog.at_level(logging.WARNING):
        answers = [new_room(client, address) for _ in range(5)]
    assert {a.status_code for a in answers} == {200}
    assert "RateLimit-Remaining" not in answers[0].headers
    assert "without a limit" in caplog.text
    assert "203.0.113.5" not in caplog.text


def test_one_visitor_is_one_ipv6_network():
    assert visitor("2001:db8:1:2::1") == visitor("2001:db8:1:2:ffff::9")
    assert visitor("2001:db8:1:2::1") != visitor("2001:db8:1:3::1")
    assert visitor("::ffff:203.0.113.5") == visitor("203.0.113.5")


def test_the_hour_passes_and_old_visitors_are_forgotten():
    now = [0.0]
    limit = HourlyLimit(clock=lambda: now[0])
    assert limit.take("a", 2) == 1
    now[0] = 1800
    assert limit.take("a", 2) == 0
    now[0] = 3599
    assert limit.take("a", 2) is None
    now[0] = 3601  # the first one is an hour old, the second is not
    assert limit.take("a", 2) == 0
    assert limit.take("a", 2) is None
    now[0] = 20000
    limit.take("b", 2)
    assert list(limit.taken) == ["b"]


def test_many_requests_at_once_do_not_slip_through():
    limit = HourlyLimit()
    with ThreadPoolExecutor(32) as pool:
        results = list(pool.map(lambda _: limit.take("a", 60), range(400)))
    assert sorted(r for r in results if r is not None) == list(range(60))


def test_open_rooms_still_work_over_the_limit(client):
    room = new_room(client, "203.0.113.5").json()
    for _ in range(5):
        new_room(client, "203.0.113.5")
    headers = {"X-Room-Key": room["key"], "CF-Connecting-IP": "203.0.113.5"}
    url = f"/rooms/{room['roomId']}"
    assert client.get(url, params={"username": "ben"}, headers=headers).status_code == 200
    assert client.patch(f"{url}/limit", params={"new_limit": 4}, headers=headers).status_code == 200
    save = {"roomId": room["roomId"], "username": "ben", "code": "x = 1"}
    assert client.post("/rooms/save", json=save, headers=headers).status_code == 200


@pytest.mark.parametrize("origin", [LIVE, PREVIEW, PROJECT, "http://localhost:3000", "http://127.0.0.1:3000"])
def test_own_websites_may_use_the_server(client, origin):
    answer = new_room(client, "203.0.113.5", Origin=origin)
    assert answer.status_code == 200
    assert answer.headers["access-control-allow-origin"] == origin
    assert "access-control-allow-credentials" not in answer.headers

    preflight = client.options("/rooms/save", headers={
        "Origin": origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-room-key",
    })
    assert preflight.status_code == 200


@pytest.mark.parametrize("origin", [
    "https://example.com",
    "null",
    "http://pair-programmer-lake.vercel.app",
    LIVE + ".evil.com",
    PREVIEW + ".evil.com",
    "https://evil.com/" + PREVIEW,
    "https://other-32n1qrgxa-jerrys-projects-9b928b50.vercel.app",
    "https://pair-programmer-x.evil.com#-jerrys-projects-9b928b50.vercel.app",
])
def test_other_websites_may_not(client, origin):
    before = rooms_stored()
    answer = new_room(client, "203.0.113.5", Origin=origin)
    assert answer.status_code == 403
    assert "access-control-allow-origin" not in answer.headers
    assert rooms_stored() == before
    assert "access-control-allow-origin" not in client.get("/docs", headers={"Origin": origin}).headers


def test_the_page_can_read_the_refusal(client):
    answers = [new_room(client, "203.0.113.5", Origin=LIVE) for _ in range(4)]
    assert answers[-1].status_code == 429
    assert answers[-1].headers["access-control-allow-origin"] == LIVE
