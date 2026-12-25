"""Invite links. Whoever has a link can join the workspace with the role it carries, until it expires.

Only a hash of the token is stored. The token travels in request bodies and the page's #fragment, so it
never appears in a server's access log.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import AppError, NotFound
from app.core.security import hash_token, new_session_token
from app.deps import current_user, workspace_member
from app.models import Invite, Membership, User, Workspace
from app.services import activity, audit
from app.services.permissions import require_role

router = APIRouter(tags=["invites"])
WS = "/api/workspaces/{workspace_id}/invites"


def _out(i: Invite) -> dict:
    return {"id": str(i.id), "role": i.role, "uses": i.uses, "expires_at": i.expires_at.isoformat(), "created_at": i.created_at.isoformat()}


class InviteIn(BaseModel):
    role: Literal["viewer", "editor", "admin"] = "editor"
    days: int = Field(default=7, ge=1, le=30)


@router.get(WS)
def list_invites(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    rows = db.scalars(select(Invite).where(Invite.workspace_id == member.workspace_id, Invite.expires_at > datetime.now(timezone.utc)).order_by(Invite.created_at.desc())).all()
    return [_out(i) for i in rows]


@router.post(WS, status_code=201)
def create_invite(body: InviteIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    if member.workspace.kind == "personal":
        raise AppError("Create a team workspace to collaborate with others.")
    token = new_session_token()
    i = Invite(workspace_id=member.workspace_id, token_hash=hash_token(token), role=body.role, created_by=member.user_id,
               expires_at=datetime.now(timezone.utc) + timedelta(days=body.days))
    db.add(i)
    db.flush()
    audit.record(db, "invite.created", actor=member.user, target_type="invite", target_id=i.id, workspace_id=member.workspace_id,
                 request=request, details={"role": body.role, "days": body.days})
    db.commit()
    return {**_out(i), "token": token}  # the only time it is shown


@router.delete(WS + "/{invite_id}", status_code=204)
def revoke_invite(invite_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    i = db.get(Invite, invite_id)
    if not i or i.workspace_id != member.workspace_id:
        raise NotFound("Invite not found.")
    audit.record(db, "invite.revoked", actor=member.user, target_type="invite", target_id=i.id, workspace_id=member.workspace_id, request=request)
    db.delete(i)
    db.commit()


class TokenIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)


def _valid(db: Session, token: str) -> Invite:
    i = db.scalar(select(Invite).where(Invite.token_hash == hash_token(token)))
    # The person who made the link must still be allowed to add people.
    maker = i and db.scalar(select(Membership).where(Membership.workspace_id == i.workspace_id, Membership.user_id == i.created_by))
    if not i or i.expires_at <= datetime.now(timezone.utc) or not maker or maker.role not in ("admin", "owner") or maker.user.status != "active":
        raise NotFound("This invite link has expired or was turned off. Ask for a new one.")
    return i


@router.post("/api/invites/preview")
def preview(body: TokenIn, db: Session = Depends(get_db)):
    i = _valid(db, body.token)
    return {"workspace": db.get(Workspace, i.workspace_id).name, "role": i.role, "invited_by": db.get(User, i.created_by).name}


@router.post("/api/invites/accept")
def accept(body: TokenIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    i = _valid(db, body.token)
    if not db.scalar(select(Membership.id).where(Membership.workspace_id == i.workspace_id, Membership.user_id == user.id)):
        db.add(Membership(workspace_id=i.workspace_id, user_id=user.id, role=i.role))
        db.execute(update(Invite).where(Invite.id == i.id).values(uses=Invite.uses + 1))
        activity.record(db, i.workspace_id, user.id, "joined", "member", user.id, f"joined as {i.role}")
        audit.record(db, "invite.accepted", actor=user, target_type="invite", target_id=i.id, workspace_id=i.workspace_id, request=request, details={"role": i.role})
        db.commit()
    return {"workspace_id": str(i.workspace_id)}
