"""Small in-memory limiter for public endpoints that cost money or disk (chat, incident reports, uploads)."""
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

_hits: dict[tuple[str, str], deque] = defaultdict(deque)
_lock = threading.Lock()


def limit_requests(name: str, limit: int, window_seconds: int):
    def _limit(request: Request) -> None:
        # Nginx on this server appends the real client address as the last entry.
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
        client = forwarded or (request.client.host if request.client else "unknown")
        now = time.monotonic()
        with _lock:
            hits = _hits[(name, client)]
            while hits and now - hits[0] > window_seconds:
                hits.popleft()
            if len(hits) >= limit:
                raise HTTPException(status_code=429, detail="Too many requests in a short time. Please wait a minute and try again.")
            hits.append(now)
            if len(_hits) > 5000:
                for key in [k for k, v in _hits.items() if not v or now - v[-1] > window_seconds]:
                    _hits.pop(key, None)
    return _limit
