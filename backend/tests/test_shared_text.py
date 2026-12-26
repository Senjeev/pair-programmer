"""Pages that send only their changes (?sync=1), next to pages that send the whole text."""
import base64
import random
import time

import pytest
from pycrdt import Doc, Map, Text

from app.services import room_service, shared_text
from app.services.shared_text import SharedText
from app.services.websocket_manager import manager_instance
from tests.test_live_rooms import client, create, eventually, room_id, stored  # noqa: F401
from tests.test_text_limit import LIMIT, next_code, put, save


@pytest.fixture(autouse=True)
def save_often(monkeypatch):
    monkeypatch.setattr(room_service, "AUTOSAVE_INTERVAL_SECONDS", 0.2)


class Page:
    """What a page does: keeps its own copy and sends only what it changes."""

    def __init__(self, ws):
        self.ws = ws
        self.id = None

    def _take(self, msg):
        update = base64.b64decode(msg["update"])
        if msg["type"] == "SYNC":
            missing = None
            if msg["doc"] == self.id and not msg["reset"]:
                server = Doc()
                server.apply_update(update)
                missing = self.doc.get_update(server.get_state())
            else:
                self.doc, self.id = Doc(), msg["doc"]
                self.text = self.doc.get("code", type=Text)
            self.sync = msg["sync"]
            self.doc.apply_update(update)
            if missing:
                self.send(missing)
        else:
            self.doc.apply_update(update)

    def next(self, kind=("SYNC", "EDIT")):
        while True:
            msg = self.ws.receive_json()
            if msg["type"] in kind:
                self._take(msg)
                return msg

    def send(self, update, sync=None):
        self.ws.send_json({"type": "EDIT", "sync": sync or self.sync, "update": base64.b64encode(update).decode()})

    def change(self, at, text="", delete=0):
        """Positions are in bytes. Returns the change without sending it."""
        before = self.doc.get_state()
        with self.doc.transaction():
            if delete:
                del self.text[at:at + delete]
            if text:
                self.text.insert(at, text)
        return self.doc.get_update(before)

    def type(self, at, text="", delete=0):
        self.send(self.change(at, text, delete))

    def __str__(self):
        return str(self.text)


def connect(client, room_id, name, sync=True):
    return client.websocket_connect(f"/ws/{room_id}/{name}{'?sync=1' if sync else ''}")


def test_two_who_type_at_once_lose_nothing(client, room_id):
    create(client, room_id, "ann")
    put(room_id, "a:\nb:\n")
    with connect(client, room_id, "ann") as w1, connect(client, room_id, "ben") as w2:
        ann, ben = Page(w1), Page(w2)
        assert ann.next()["type"] == ben.next()["type"] == "SYNC"
        for i in range(40):  # neither has seen anything of the other yet
            ann.type(2 + i, "A")
            ben.type(5 + i, "B")
        for page in (ann, ben):
            for _ in range(40):
                page.next()
        assert str(ann) == str(ben) == "a:" + "A" * 40 + "\nb:" + "B" * 40 + "\n"
        eventually(lambda: stored(room_id)[0] == str(ann))


def test_the_others_hear_who_changed_it(client, room_id):
    create(client, room_id, "ann")
    with connect(client, room_id, "ann") as w1, connect(client, room_id, "ben") as w2:
        ann, ben = Page(w1), Page(w2)
        ann.next(), ben.next()
        ann.type(0, "hi 😀")
        assert ben.next()["sender"] == "ann"
        assert str(ben) == "hi 😀"


def test_old_and_new_pages_together(client, room_id):
    create(client, room_id, "ann")
    put(room_id, "one\r\ntwo")
    with connect(client, room_id, "ann") as w1, connect(client, room_id, "old", sync=False) as old:
        ann = Page(w1)
        ann.next()
        assert str(ann) == "one\ntwo"  # one kind of line end for everyone
        next_code(old)
        ann.type(3, " é")
        assert next_code(old) == {"type": "CODE_UPDATE", "code": "one é\ntwo", "sender": "ann"}
        old.send_json({"type": "CODE_UPDATE", "code": "one é\r\n😀two!"})
        msg = ann.next()
        assert (msg["type"], msg["sender"]) == ("EDIT", "old")
        assert str(ann) == "one é\n😀two!"
        assert len(msg["update"]) < 200  # a change, not the whole text
        old.send_json({"type": "CODE_UPDATE", "code": ""})
        ann.next()
        assert str(ann) == ""
        eventually(lambda: stored(room_id)[0] == "")


def test_rooms_with_only_old_pages_work_as_before(client, room_id):
    create(client, room_id, "ann")
    with connect(client, room_id, "ann", sync=False) as ann, connect(client, room_id, "ben", sync=False) as ben:
        ann.send_json({"type": "CODE_UPDATE", "code": "a\r\nb"})
        assert next_code(ben)["code"] == "a\r\nb"
        assert room_id not in manager_instance.shared
        ben.send_json({"type": "EDIT", "sync": 1, "update": ""})  # never asked for it
        ben.send_json({"type": "CODE_UPDATE", "code": "c"})
        assert next_code(ann)["code"] == "c"


def test_a_page_that_comes_back_brings_what_it_wrote_and_gets_the_rest(client, room_id):
    create(client, room_id, "ann")
    put(room_id, "-")
    with connect(client, room_id, "ben") as w2:
        ben = Page(w2)
        ben.next()
        with connect(client, room_id, "ann") as w1:
            ann = Page(w1)
            ann.next()
        ann.change(0, "ann")  # not sent: the line was down
        ben.type(1, "ben")
        with connect(client, room_id, "ann") as w1:
            ann.ws = w1
            assert ann.next()["type"] == "SYNC"
            ben.next()
            assert str(ann) == str(ben) == "ann-ben"


def test_text_appears_once_after_everyone_left_or_a_restart(client, room_id):
    create(client, room_id, "ann")
    with connect(client, room_id, "ann") as w1:
        ann = Page(w1)
        ann.next()
        ann.type(0, "once")
        eventually(lambda: manager_instance.get_code(room_id) == "once")
    eventually(lambda: room_id not in manager_instance.shared)  # nothing is kept
    assert manager_instance.get_code(room_id) is None
    old_id = ann.id
    with connect(client, room_id, "ann") as w1:
        ann.ws = w1
        ann.next()
        assert ann.id != old_id
        assert str(ann) == "once"


def test_too_much_is_refused_and_the_page_starts_over(client, room_id):
    create(client, room_id, "ann")
    full = "😀" * (LIMIT - 1)
    put(room_id, full)
    with connect(client, room_id, "ann") as w1, connect(client, room_id, "ben") as w2:
        ann, ben = Page(w1), Page(w2)
        ann.next(), ben.next()
        ann.type(0, "x")  # exactly full
        ben.next()
        ann.type(0, "y")
        ann.type(0, "z")  # sent before the answer: also dropped
        assert ann.next()["reset"] is True
        assert str(ann) == "x" + full
        ann.type(0, "", delete=1)
        ann.type(0, "w")
        ben.next(), ben.next()
        assert str(ben) == str(ann) == "w" + full  # never saw y or z
        assert manager_instance.get_code(room_id) == str(ben)


def test_a_longer_room_from_before_can_only_shrink(client, room_id):
    create(client, room_id, "ann")
    put(room_id, "x" * 150_000)
    with connect(client, room_id, "ann") as w1:
        ann = Page(w1)
        ann.next()
        ann.type(0, "y")
        assert ann.next()["reset"] is True
        ann.type(0, "", delete=10)
        eventually(lambda: manager_instance.get_code(room_id) == "x" * 149_990)


@pytest.mark.parametrize("bad", ["", "not base64!", "////", base64.b64encode(b"\xff" * 99).decode(), None, 7, "é"])
def test_a_broken_change_harms_nobody(client, room_id, bad):
    create(client, room_id, "ann")
    put(room_id, "safe")
    with connect(client, room_id, "ann") as w1, connect(client, room_id, "ben") as w2:
        ann, ben = Page(w1), Page(w2)
        ann.next(), ben.next()
        ann.ws.send_json({"type": "EDIT", "sync": ann.sync, "update": bad})
        assert ann.next()["reset"] is True
        ann.type(4, "!")
        ben.next()
        assert str(ann) == str(ben) == "safe!"


def test_only_plain_text_gets_in():
    server = SharedText("text")
    for fill in (lambda d: d.get("hidden", type=Text).insert(0, "z"),
                 lambda d: d.get("code", type=Map).update({"a": "z"}),
                 lambda d: d.get("code", type=Text).insert(0, "z", {"bold": True}),
                 lambda d: d.get("code", type=Text).insert_embed(0, {"a": 1})):
        page = Doc()
        fill(page)
        assert not server.apply(page.get_update())
    assert server.text == "text"


@pytest.mark.parametrize("update", [
    bytes([1, 255, 255, 255, 255, 15, 1, 0]),  # says that billions of parts follow
    bytes([255, 255, 255, 255, 15]),
    bytes([0, 1, 1, 255, 255, 255, 255, 15]),
    b"\xff" * 60,
    b"\x00" * 1_000_001,
])
def test_a_message_cannot_claim_more_than_it_holds(update):
    started = time.perf_counter()
    assert not SharedText("text").apply(update)
    assert time.perf_counter() - started < 0.5


def test_a_document_that_grew_too_much_is_started_again(client, room_id, monkeypatch):
    monkeypatch.setattr(shared_text, "MAX_STATE_BYTES", 3_000)
    create(client, room_id, "ann")
    put(room_id, "text")
    with connect(client, room_id, "ann") as w1, connect(client, room_id, "ben") as w2:
        ann, ben = Page(w1), Page(w2)
        ann.next(), ben.next()
        first = ann.id
        for i in range(400):  # each letter apart, so that they do not merge
            ann.change(0, "x")
            ann.change(1, "", delete=1)
        ann.send(ann.doc.get_update())
        while ben.id == first:
            ben.next()
        while ann.id == first:
            ann.next()
        assert str(ann) == str(ben) == manager_instance.get_code(room_id)
        ben.type(0, "still works ")
        ann.next()
        assert str(ann) == str(ben)
        assert len(manager_instance.shared[room_id].state()) < 1000


def test_typing_a_lot_does_not_start_over(monkeypatch):
    monkeypatch.setattr(shared_text, "MAX_STATE_BYTES", 20_000)
    server, page = SharedText(""), Doc()
    page.apply_update(server.state())
    text = page.get("code", type=Text)
    for i in range(2000):  # far more is sent than stays
        before = page.get_state()
        text.insert(i, "x")
        assert server.apply(page.get_update(before))
        assert not server.is_bulky()
    assert server.text == "x" * 2000


def test_saving_by_hand_takes_the_servers_text(client, room_id):
    create(client, room_id, "ann")
    with connect(client, room_id, "ann") as w1:
        ann = Page(w1)
        ann.next()
        ann.type(0, "what everyone sees")
        eventually(lambda: manager_instance.get_code(room_id) == "what everyone sees")
        assert save(client, room_id, "an outdated copy") in (200, 304)
        assert stored(room_id)[0] == "what everyone sees"


def test_characters_the_database_refuses(client, room_id):
    create(client, room_id, "ann")
    with connect(client, room_id, "ann") as w1:
        ann = Page(w1)
        ann.next()
        ann.type(0, "a\x00b")
        eventually(lambda: stored(room_id)[0] == "ab")


@pytest.mark.parametrize("seed", range(8))
def test_random_edits_end_the_same_everywhere(seed):
    """Changes arrive late and mixed, and an old page keeps sending whole texts."""
    r = random.Random(seed)
    server = SharedText("start 😀\n")
    pages = [Page(None) for _ in range(r.randint(2, 5))]
    for page in pages:
        page._take({"type": "SYNC", "doc": server.id, "sync": 1, "reset": False,
                    "update": base64.b64encode(server.state()).decode()})
    to_server, to_page = [[] for _ in pages], [[] for _ in pages]

    def deliver(i):
        update = to_server[i].pop(0)
        assert server.apply(update)
        for j, queue in enumerate(to_page):
            if j != i:
                queue.append(update)

    for _ in range(400):
        i, what = r.randrange(len(pages)), r.random()
        if what < 0.45:
            text = str(pages[i])
            k = r.randint(0, len(text))
            at = len(text[:k].encode())
            gone = len(text[k:k + r.randint(0, 3)].encode())
            to_server[i].append(pages[i].change(at, r.choice(["a", "é", "😀", "\n", "  if x:\n"]), gone))
        elif what < 0.5:
            text = server.text
            k = r.randint(0, len(text))
            wanted = text[:k] + r.choice(["O", "ö😀", ""]) + text[k + r.randint(0, 4):]
            update = server.replace(wanted)
            assert server.text == wanted
            for queue in to_page:
                queue.append(update)
        elif what < 0.75 and to_server[i]:
            deliver(i)
        elif to_page[i]:
            pages[i].doc.apply_update(to_page[i].pop(0))
    for i in range(len(pages)):
        while to_server[i]:
            deliver(i)
    for page, queue in zip(pages, to_page):
        for update in queue:
            page.doc.apply_update(update)
    assert {str(page) for page in pages} == {server.text}
