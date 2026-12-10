import uuid
from datetime import datetime, timezone

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import Forbidden, NotFound, Unauthorized
from app.core.security import hash_token
from app.models import AuthSession, Membership, User


def current_session(request: Request, db: Session = Depends(get_db)) -> AuthSession:
    token = request.cookies.get(get_settings().session_cookie_name)
    if not token:
        raise Unauthorized("Sign in to continue.")
    sess = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_token(token)))
    if not sess or sess.expires_at < datetime.now(timezone.utc):
        raise Unauthorized("Your session has expired. Sign in again.")
    if sess.user.status != "active":
        raise Unauthorized("This account is disabled.")
    return sess


def current_user(sess: AuthSession = Depends(current_session)) -> User:
    return sess.user


def workspace_member(
    workspace_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> Membership:
    member = db.scalar(
        select(Membership).where(
            Membership.workspace_id == workspace_id, Membership.user_id == user.id
        )
    )
    if not member:
        raise NotFound("Workspace not found.")
    return member


def it_admin(user: User = Depends(current_user)) -> User:
    """IT administrators run the platform. This grants no access to workspace content."""
    if user.admin_role != "it_admin":
        raise Forbidden("This needs the IT administrator role.")
    return user


def audit_reader(user: User = Depends(current_user)) -> User:
    if user.admin_role not in ("it_admin", "auditor"):
        raise Forbidden("This needs the IT administrator or auditor role.")
    return user
