"""Small, dependency-free signed tokens (HS256) for the authority workspace."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any

from app.core.config import settings


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _signing_key() -> bytes | None:
    """AUTH_SECRET if set, otherwise a key derived from the password, so changing the password signs everyone out."""
    if len(settings.auth_secret.strip()) >= 32:
        return settings.auth_secret.strip().encode()
    if settings.authority_password.strip():
        return hashlib.pbkdf2_hmac("sha256", settings.authority_password.strip().encode(), b"urbansaarthi-authority-token", 200_000)
    return None


_key_cache: dict[tuple[str, str], bytes | None] = {}


def _key() -> bytes | None:
    inputs = (settings.auth_secret, settings.authority_password)
    if inputs not in _key_cache:
        _key_cache.clear()
        _key_cache[inputs] = _signing_key()
    return _key_cache[inputs]


def create_access_token(subject: str, role: str) -> tuple[str, int]:
    key = _key()
    if key is None:
        raise RuntimeError("Set AUTHORITY_PASSWORD before creating sign-in tokens.")
    now, ttl = int(time.time()), max(5, int(settings.auth_session_minutes)) * 60
    header = _b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64encode(json.dumps({"sub": subject, "role": role, "iat": now, "exp": now + ttl}, separators=(",", ":")).encode())
    signature = hmac.new(key, f"{header}.{payload}".encode(), hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64encode(signature)}", ttl


def decode_access_token(token: str) -> dict[str, Any] | None:
    key = _key()
    if key is None:
        return None
    try:
        header, payload, signature = token.split(".", 2)
        if json.loads(_b64decode(header)).get("alg") != "HS256":
            return None
        expected = hmac.new(key, f"{header}.{payload}".encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, _b64decode(signature)):
            return None
        data = json.loads(_b64decode(payload))
        return data if int(data.get("exp", 0)) > int(time.time()) else None
    except (ValueError, TypeError, AttributeError, UnicodeDecodeError):
        return None
