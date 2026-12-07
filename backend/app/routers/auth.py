from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError, Conflict, Unauthorized
from app.core.security import hash_password, hash_token, login_limiter, new_session_token, verify_password
from app.deps import current_session, current_user
from app.models import AuthSession, Membership, User, Workspace
from app.services.workflows import install_builtins

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterIn(BaseModel):
    email: CampusEmail
    name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=8, max_length=200)


class LoginIn(BaseModel):
    email: CampusEmail
    password: str


def _start_session(db: Session, user: User, request: Request, response: Response) -> None:
    s = get_settings()
    token = new_session_token()
    db.add(
        AuthSession(
            user_id=user.id, token_hash=hash_token(token),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=s.session_ttl_hours),
            user_agent=(request.headers.get("user-agent") or "")[:400],
        )
    )
    db.commit()
    response.set_cookie(
        s.session_cookie_name, token, max_age=s.session_ttl_hours * 3600, httponly=True,
        secure=s.cookie_secure, samesite="lax", path="/",
    )


def create_personal_workspace(db: Session, user: User) -> Workspace:
    ws = Workspace(name=f"{user.name.split(' ')[0]}'s workspace", kind="personal", created_by=user.id)
    db.add(ws)
    db.flush()
    db.add(Membership(workspace_id=ws.id, user_id=user.id, role="owner"))
    install_builtins(db, ws.id)
    return ws


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = body.email.lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise Conflict("An account with this email already exists.")
    user = User(email=email, name=body.name.strip(), password_hash=hash_password(body.password))
    db.add(user)
    db.flush()
    create_personal_workspace(db, user)
    db.commit()
    _start_session(db, user, request, response)
    return {"user": S.user(user)}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = body.email.lower()
    ip = request.client.host if request.client else "?"
    if not login_limiter.allow(f"{ip}:{email}"):
        raise AppError("Too many sign-in attempts. Try again in a few minutes.", code="rate_limited", status_code=429)
    user = db.scalar(select(User).where(func.lower(User.email) == email))
    if not user or not verify_password(body.password, user.password_hash):
        raise Unauthorized("Incorrect email or password.")
    # Clean up this user's expired sessions opportunistically.
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.expires_at < datetime.now(timezone.utc)))
    _start_session(db, user, request, response)
    return {"user": S.user(user)}


@router.post("/logout", status_code=204)
def logout(response: Response, sess: AuthSession = Depends(current_session), db: Session = Depends(get_db)):
    db.execute(delete(AuthSession).where(AuthSession.id == sess.id))
    db.commit()
    response.delete_cookie(get_settings().session_cookie_name, path="/")
    response.status_code = 204
    return response


@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Workspace, Membership.role).join(Membership, Membership.workspace_id == Workspace.id)
        .where(Membership.user_id == user.id).order_by(Workspace.created_at)
    ).all()
    return {"user": S.user(user), "workspaces": [S.workspace(w, r) for w, r in rows]}


class ProfileIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    current_password: str | None = None
    new_password: str | None = Field(default=None, min_length=8, max_length=200)


@router.patch("/me")
def update_me(body: ProfileIn, user: User = Depends(current_user), sess: AuthSession = Depends(current_session), db: Session = Depends(get_db)):
    user = db.merge(user)
    if body.name:
        user.name = body.name.strip()
    if body.new_password:
        if not body.current_password or not verify_password(body.current_password, user.password_hash):
            raise Unauthorized("Current password is incorrect.")
        user.password_hash = hash_password(body.new_password)
        # Sign out every other session.
        db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.id != sess.id))
    db.commit()
    return {"user": S.user(user)}
