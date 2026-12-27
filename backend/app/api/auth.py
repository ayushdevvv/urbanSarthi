"""Authority sign-in: one shared password, set on the server, exchanged for a short-lived token."""
import hmac
import time

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.tokens import create_access_token
from app.dependencies import authority_token_payload, authority_writes_open
from app.services.rate_limit import limit_requests

router = APIRouter(prefix="/access", tags=["Authority access"])


class LoginInput(BaseModel):
    password: str = Field(min_length=1, max_length=256)


@router.post("/login", dependencies=[Depends(limit_requests("authority-login", 8, 300))])
def login(payload: LoginInput):
    expected = settings.authority_password.strip()
    if not expected:
        raise HTTPException(status_code=503, detail="Authority sign-in is not set up on this server. Add AUTHORITY_PASSWORD to the backend .env file, then restart it. The judge demo still works.")
    if not hmac.compare_digest(payload.password.encode(), expected.encode()):
        time.sleep(0.4)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="That password is not right.")
    token, expires_in = create_access_token("authority", "operator")
    return {"access_token": token, "token_type": "bearer", "expires_in": expires_in, "role": "operator"}


@router.get("/status")
def access_status(request: Request):
    return {
        "signed_in": authority_token_payload(request) is not None,
        "sign_in_available": bool(settings.authority_password.strip()),
        "changes_allowed_without_sign_in": authority_writes_open(),
    }
