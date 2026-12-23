"""Personal access tokens for AI agents and scripts.

Managed only from a signed-in browser session (a token can't mint or list tokens). Each token acts as
its owner, never with more access: read or write scope, optionally one workspace, and always an expiry.
"""

import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import AppError, NotFound
from app.core.security import hash_token
from app.deps import current_user
from app.models import ApiToken, Membership, User
from app.services import audit

router = APIRouter(prefix="/api/tokens", tags=["tokens"])

TOKEN_PREFIX = "modai_"
MAX_TOKENS_PER_USER = 25


class TokenIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    scope: Literal["read", "write"] = "read"
    workspace_id: uuid.UUID | None = None
    expires_in_days: int = Field(default=90, ge=1, le=365)


def serialize(t: ApiToken) -> dict:
    now = datetime.now(timezone.utc)
    status = "revoked" if t.revoked_at else "expired" if t.expires_at <= now else "active"
    return {
        "id": str(t.id),
        "name": t.name,
        "prefix": t.prefix,
        "scope": t.scope,
        "workspace_id": str(t.workspace_id) if t.workspace_id else None,
        "created_at": t.created_at.isoformat(),
        "expires_at": t.expires_at.isoformat(),
        "last_used_at": t.last_used_at.isoformat() if t.last_used_at else None,
        "status": status,
    }


@router.get("")
def list_tokens(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(ApiToken).where(ApiToken.user_id == user.id).order_by(ApiToken.created_at.desc())).all()
    return [serialize(t) for t in rows]


@router.post("", status_code=201)
def create_token(body: TokenIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.workspace_id:
        member = db.scalar(select(Membership).where(Membership.workspace_id == body.workspace_id, Membership.user_id == user.id))
        if not member:
            raise NotFound("Workspace not found.")
    active = db.scalars(
        select(ApiToken).where(ApiToken.user_id == user.id, ApiToken.revoked_at.is_(None), ApiToken.expires_at > datetime.now(timezone.utc))
    ).all()
    if len(active) >= MAX_TOKENS_PER_USER:
        raise AppError(f"You can have at most {MAX_TOKENS_PER_USER} active tokens. Revoke one first.")
    raw = TOKEN_PREFIX + secrets.token_urlsafe(32)
    t = ApiToken(
        user_id=user.id, name=body.name.strip(), token_hash=hash_token(raw), prefix=raw[: len(TOKEN_PREFIX) + 4],
        scope=body.scope, workspace_id=body.workspace_id,
        expires_at=datetime.now(timezone.utc) + timedelta(days=body.expires_in_days),
    )
    db.add(t)
    db.flush()
    audit.record(db, "token.create", actor=user, target_type="api_token", target_id=t.id, workspace_id=body.workspace_id,
                 request=request, details={"scope": body.scope, "expires_in_days": body.expires_in_days})
    db.commit()
    # The only time the token is ever returned.
    return {**serialize(t), "token": raw}


@router.delete("/{token_id}", status_code=204)
def revoke_token(token_id: uuid.UUID, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = db.get(ApiToken, token_id)
    if not t or t.user_id != user.id:
        raise NotFound("Token not found.")
    if not t.revoked_at:
        t.revoked_at = datetime.now(timezone.utc)
        audit.record(db, "token.revoke", actor=user, target_type="api_token", target_id=t.id, request=request)
        db.commit()
