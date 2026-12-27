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
from app.core.config import get_settings
from app.core.emails import CampusEmail
from app.core.errors import AppError, NotFound
from app.core.security import hash_token, new_session_token
from app.deps import current_user, workspace_member
from app.models import Invite, Membership, User, Workspace
from app.services import activity, audit, mailer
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


def _make(db: Session, member: Membership, role: str, days: int, request: Request) -> tuple[Invite, str]:
    require_role(member, "admin")
    if member.workspace.kind == "personal":
        raise AppError("Create a team workspace to collaborate with others.")
    token = new_session_token()
    i = Invite(workspace_id=member.workspace_id, token_hash=hash_token(token), role=role, created_by=member.user_id,
               expires_at=datetime.now(timezone.utc) + timedelta(days=days))
    db.add(i)
    db.flush()
    audit.record(db, "invite.created", actor=member.user, target_type="invite", target_id=i.id, workspace_id=member.workspace_id,
                 request=request, details={"role": role, "days": days})
    return i, token


@router.post(WS, status_code=201)
def create_invite(body: InviteIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    i, token = _make(db, member, body.role, body.days, request)
    db.commit()
    return {**_out(i), "token": token}  # the only time it is shown


class InviteEmailIn(InviteIn):
    emails: list[CampusEmail] = Field(min_length=1, max_length=20)


@router.post(WS + "/email", status_code=201)
def email_invites(body: InviteEmailIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Email a link to each person. Every address gets its own link, so one can be turned off alone."""
    require_role(member, "admin")
    people = list(dict.fromkeys(body.emails))
    conn = mailer.ready_for(db, member.user, len(people))
    site = (get_settings().public_url or request.headers.get("origin") or "").rstrip("/")
    if not site.startswith(("https://", "http://")):
        raise AppError("Set PUBLIC_URL on the server, so invitations can link to modAI.")
    sent, failed = [], []
    for to in people:
        i, token = _make(db, member, body.role, body.days, request)
        try:
            mailer.send(conn, to=to, subject=f"{member.user.name} invited you to {member.workspace.name} on modAI", reply_to=member.user.email,
                        body=f"{member.user.name} invited you to join {member.workspace.name} on modAI.\n\nJoin here:\n{site}/join#{token}\n\nThe link works for {body.days} day{'s' if body.days != 1 else ''}. If you weren't expecting this, you can ignore it.\n")
        except AppError as exc:
            db.rollback()
            failed.append({"email": to, "reason": exc.message})
            continue
        audit.record(db, "invite.emailed", actor=member.user, target_type="invite", target_id=i.id, workspace_id=member.workspace_id, request=request, details={"to": to, "role": body.role})
        db.commit()
        sent.append(to)
    return {"sent": sent, "failed": failed}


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
