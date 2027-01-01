"""Who is calling, and what they may change.

Three kinds of caller:
  visitor   - anyone using the citizen pages. The browser sends a random X-Visitor-ID, so each
              visitor sees only their own trips. No name, email or password is stored.
  judge     - anyone who opens the authority pages without signing in. They can look at
              everything but cannot change shared data.
  authority - someone who signed in with AUTHORITY_PASSWORD. They can also make changes.

On a developer's own machine (APP_ENV=development) with no password set, changes are open so the
project still runs with zero setup. In production, no password means no changes at all.
"""
import hashlib
import hmac
import os
import re
from collections.abc import Callable

from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.tokens import decode_access_token
from app.db import get_db
from app.models import User

DEMO_EMAIL = "demo-admin@urbansaarthi.local"
READ_METHODS = {"GET", "HEAD", "OPTIONS"}

# Requests that change something but are meant for the public, or carry their own device key.
# Everything else that is not a read needs an authority sign-in.
PUBLIC_WRITES = tuple(re.compile(pattern) for pattern in (
    r"/access/login$",
    r"/routing/plan$",
    r"/trips(/.*)?$",
    r"/agent/(citizen/chat|authority/chat|incidents)$",
    r"/ticketing/.*$", r"/tickets?(/.*)?$",
    r"/iot/telemetry$",                       # checks IOT_DEMO_KEY
    r"/.*telemetry/batch$",                   # checks the device key
    r"/.*devices/(claim|provision)$",         # checks the claim code / IOT_ADMIN_KEY
    r"/.*devices/[^/]+/(rotate-key|rotate-claim|calibration)$",
    r"/.*interventions/\d+$",                 # checks IOT_ADMIN_KEY
    # Calculations only: nothing is saved.
    r"/traffic/simulation/plan-scenario$",
    r"/traffic-detection/(analyze(-video)?|ops-preview)$",
    r"/.*(analyze|predict-form|emissions/estimate)$",
))


def authority_writes_open() -> bool:
    """True only on a development machine where nobody has set a password."""
    return settings.app_env.lower() != "production" and not settings.authority_password.strip()


def authority_token_payload(request: Request) -> dict | None:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    return decode_access_token(token.strip()) if scheme.lower() == "bearer" and token else None


def _sign_in_required() -> HTTPException:
    return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to the authority workspace to make changes. The judge demo is view-only.")


def guard_writes(request: Request) -> None:
    """Applied to the whole API: a new endpoint that writes is protected unless it is listed above."""
    if request.method in READ_METHODS or authority_writes_open():
        return
    path = request.url.path.removeprefix(settings.api_v1_prefix.rstrip("/"))
    if any(pattern.fullmatch(path) for pattern in PUBLIC_WRITES):
        return
    if authority_token_payload(request) or _valid_ingestion_key(request.headers.get("x-ingestion-key")):
        return
    raise _sign_in_required()


def _get_or_create(db: Session, email: str, name: str, role: str) -> User:
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(email=email, full_name=name, password_hash="no-password-login", role=role, is_active=True, preferences={})
        db.add(user)
        try:
            db.commit()
        except IntegrityError:            # two first requests from one browser at the same moment
            db.rollback()
            return db.scalar(select(User).where(User.email == email))
        db.refresh(user)
    return user


def _operator(db: Session) -> User:
    user = _get_or_create(db, DEMO_EMAIL, "UrbanSaarthi Operator", "admin")
    if user.role != "admin" or not user.is_active:
        user.role, user.is_active = "admin", True
        db.commit()
    return user


def get_optional_user(x_visitor_id: str | None = Header(default=None), db: Session = Depends(get_db)) -> User:
    """The visitor behind this request. Only a hash of the browser's random ID is stored."""
    raw = (x_visitor_id or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9-]{16,64}", raw):
        raw = "no-visitor-id"
    digest = hashlib.sha256(raw.encode()).hexdigest()[:32]
    return _get_or_create(db, f"visitor-{digest}@visitors.urbansaarthi.local", "Visitor", "citizen")


def get_current_user(user: User = Depends(get_optional_user)) -> User:
    return user


def require_roles(*allowed_roles: str) -> Callable:
    """Operator endpoints: reading is open for the judge demo, writing is stopped by guard_writes."""
    def _require_role(request: Request, db: Session = Depends(get_db)) -> User:
        if "operator" not in allowed_roles and not (authority_token_payload(request) or authority_writes_open()):
            raise _sign_in_required()      # admin-only lists, such as user accounts
        return _operator(db)
    return _require_role


def _valid_ingestion_key(value: str | None) -> bool:
    expected = os.getenv("INGESTION_KEY", "").strip()
    return bool(expected and value and hmac.compare_digest(expected.encode(), value.encode()))


def require_ingestion_access(request: Request, db: Session = Depends(get_db)) -> User:
    if authority_writes_open() or authority_token_payload(request) or _valid_ingestion_key(request.headers.get("x-ingestion-key")):
        return _operator(db)
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="A valid X-Ingestion-Key or an authority sign-in is required.")
