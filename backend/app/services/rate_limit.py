import ipaddress
import logging
import threading
import time
from collections import deque
from typing import Callable, Deque, Dict, Optional

logger = logging.getLogger(__name__)

HOUR = 3600


class HourlyLimit:
    """Counts in memory, so it starts again with the server."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.taken: Dict[str, Deque[float]] = {}
        self._lock = threading.Lock()  # rooms are created in several threads
        self._next_sweep = 0.0

    def take(self, who: str, limit: int) -> Optional[int]:
        """How many are left after this one, or None when there was none left."""
        with self._lock:
            now = self.clock()
            if now >= self._next_sweep:
                self.taken = {w: t for w, t in self.taken.items() if t[-1] > now - HOUR}
                self._next_sweep = now + HOUR
            times = self.taken.setdefault(who, deque())
            while times and times[0] <= now - HOUR:
                times.popleft()
            if len(times) >= limit:
                return None
            times.append(now)
            return limit - len(times)

    def clear(self):
        with self._lock:
            self.taken.clear()


room_limit = HourlyLimit()


def visitor(address: Optional[str]) -> Optional[str]:
    """Who to count, from the CF-Connecting-IP header.

    Cloudflare, in front of Render, sets that header and refuses requests that
    bring their own. X-Forwarded-For can be faked, so do not use it here.
    """
    try:
        ip = ipaddress.ip_address(address or "")
    except ValueError:
        # Counting everyone as one visitor would lock everyone out.
        logger.warning("No usable CF-Connecting-IP header: rooms are created without a limit")
        return None
    if ip.version == 6:
        if ip.ipv4_mapped:
            return str(ip.ipv4_mapped)
        # One visitor usually has a whole /64.
        return str(ipaddress.IPv6Network((ip, 64), strict=False))
    return str(ip)
