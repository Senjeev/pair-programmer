"""One text that several people change at once (Yjs, by way of pycrdt).

Use it only on the event loop: a document belongs to the thread that made it.
"""
import secrets
from typing import Optional

from pycrdt import Doc, Text

from app.services.room_service import MAX_CODE_LENGTH, RoomService

NAME = "code"  # of the text inside the document; pages use the same
MAX_UPDATE_BYTES = 1_000_000
MAX_UPDATE_PARTS = 20_000
# A document remembers more than its text. Beyond this it is started again.
MAX_STATE_BYTES = 5_000_000


class _Reader:
    def __init__(self, data: bytes):
        self.data = data
        self.at = 0
        self.parts = 0

    def number(self) -> int:
        value = shift = 0
        while True:
            byte = self.data[self.at]  # IndexError at the end
            self.at += 1
            value |= (byte & 127) << shift
            if byte < 128:
                break
            shift += 7
            if shift > 49:
                raise ValueError("number too long")
        return value

    def string(self) -> bytes:
        length = self.number()
        if length > len(self.data) - self.at:
            raise ValueError("longer than the message")
        self.at += length
        return self.data[self.at - length:self.at]

    def id(self):
        self.number(), self.number()

    def count(self) -> range:
        """How many parts follow. pycrdt reserves memory for as many as it is told."""
        number = self.number()
        self.parts += number
        if self.parts > MAX_UPDATE_PARTS:
            raise ValueError("too many parts")
        return range(number)


def is_text_edit(update: bytes) -> bool:
    """Whether a change from a page only puts in and deletes plain text of the shared text.

    Follows the Yjs update format, version 1.
    """
    if len(update) > MAX_UPDATE_BYTES:
        return False
    read = _Reader(update)
    try:
        for _ in read.count():  # people
            parts = read.count()
            read.id()
            for _ in parts:
                info = read.data[read.at]
                read.at += 1
                kind = info & 31
                if kind in (0, 10):  # cleaned up, or left out
                    read.number()
                    continue
                if kind not in (1, 4):  # deleted, or text
                    return False
                if info & 128:
                    read.id()  # what it comes after
                if info & 64:
                    read.id()  # what it comes before
                if not info & 192:
                    if read.number() != 1 or read.string() != NAME.encode() or info & 32:
                        return False
                if kind == 1:
                    read.number()
                else:
                    read.string().decode()
        for _ in read.count():  # deletions, by person
            read.number()
            for _ in read.count():
                read.id()
    except (IndexError, ValueError):
        return False
    return read.at == len(update)


def _same_start(a: str, b: str) -> int:
    low, high = 0, min(len(a), len(b))
    while low < high:
        middle = (low + high + 1) // 2
        if a[low:middle] == b[low:middle]:
            low = middle
        else:
            high = middle - 1
    return low


def _open(state: Optional[bytes] = None):
    doc = Doc()
    if state:
        doc.apply_update(state)
    return doc, doc.get(NAME, type=Text)


class SharedText:
    def __init__(self, text: str):
        # Pages compare this. With a new document they must not bring their old
        # copy along, or the whole text would appear twice.
        self.id = secrets.token_hex(8)
        self._doc, self._text = _open()
        self._text += self.one_line_end(text)
        self._received = 0

    @staticmethod
    def one_line_end(text: str) -> str:
        """Browsers on Windows send two characters. Positions must be the same for all."""
        return text.replace("\r\n", "\n").replace("\r", "\n")

    @property
    def text(self) -> str:
        return str(self._text)

    def state(self) -> bytes:
        return self._doc.get_update()

    def apply(self, update: bytes) -> bool:
        """Take in a change from a page. False if it is broken or makes the text too long."""
        if not is_text_edit(update):
            return False
        try:
            if len(self.text) + len(update) > MAX_CODE_LENGTH:  # rare, so try it on a copy
                trial, text = _open(self.state())
                trial.apply_update(update)
                if RoomService.is_too_long(str(text), self.text):
                    return False
            self._doc.apply_update(update)
        except ValueError:
            return False
        self._received += len(update)
        return True

    def replace(self, text: str) -> bytes:
        """Take in the whole text of a page from before. Returns it as a change."""
        old, new = self.text, self.one_line_end(text)
        start = _same_start(old, new)
        end = _same_start(old[start:][::-1], new[start:][::-1])
        before = self._doc.get_state()
        at = len(old[:start].encode())  # pycrdt counts bytes
        gone = len(old[start:len(old) - end].encode())
        with self._doc.transaction():
            if gone:
                del self._text[at:at + gone]
            if start < len(new) - end:
                self._text.insert(at, new[start:len(new) - end])
        update = self._doc.get_update(before)
        self._received += len(update)
        return update

    def is_bulky(self) -> bool:
        if self._received <= MAX_STATE_BYTES:
            return False  # nearly always: no need to measure
        self._received = len(self.state())
        return self._received > MAX_STATE_BYTES
