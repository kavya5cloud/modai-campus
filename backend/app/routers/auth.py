from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError, Conflict, Forbidden, NotFound, Unauthorized
from app.core.security import hash_password, hash_token, login_limiter, new_session_token, verify_password
from app.deps import current_session, current_user
from app.models import AuthSession, Membership, OrgUnit, User, Workspace
from app.services import audit, oidc, platform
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


def _registration_allowed(db: Session, email: str) -> None:
    mode = platform.get("registration_mode", db)
    if mode == "closed":
        raise Forbidden("Self sign-up is turned off. Use campus sign-in, or ask the IT administrator for an account.")
    if mode == "domains":
        domains = platform.get("allowed_email_domains", db)
        domain = email.rsplit("@", 1)[-1]
        if not any(domain == d or domain.endswith("." + d) for d in domains):
            raise Forbidden("Sign-up is limited to campus email addresses." + (f" Use an address at {', '.join(domains)}." if domains else ""))


@router.get("/providers")
def providers(db: Session = Depends(get_db)):
    """What the sign-in page should offer."""
    st = platform.all_settings(db)
    return {
        "institution": st["institution_name"],
        "local": st["local_login_enabled"],
        "registration": st["registration_mode"],
        "engineer_contact": st["engineer_contact"],
        "sso": {"name": get_settings().oidc_display_name, "url": "/api/auth/oidc/start"} if oidc.enabled() else None,
        "max_upload_mb": get_settings().max_upload_mb,
    }


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = body.email.lower()
    first_account = db.scalar(select(func.count()).select_from(User)) == 0
    if not first_account:
        try:
            _registration_allowed(db, email)
        except Forbidden:
            audit.record_now("auth.register", actor_email=email, request=request, outcome="denied", details={"reason": "policy"})
            raise
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise Conflict("An account with this email already exists.")
    user = User(
        email=email, name=body.name.strip(), password_hash=hash_password(body.password),
        campus_role="staff" if first_account else platform.get("default_campus_role", db),
        # The very first account runs the installation.
        admin_role="it_admin" if first_account else "none",
        last_login_at=datetime.now(timezone.utc),
    )
    db.add(user)
    db.flush()
    create_personal_workspace(db, user)
    audit.record(db, "auth.register", actor=user, target_type="user", target_id=user.id, request=request,
                 details={"admin": first_account})
    db.commit()
    _start_session(db, user, request, response)
    return {"user": S.user(user)}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = body.email.lower()
    ip = request.client.host if request.client else "?"
    if not login_limiter.allow(f"{ip}:{email}"):
        audit.record_now("auth.login", actor_email=email, request=request, outcome="denied", details={"reason": "rate_limited"})
        raise AppError("Too many sign-in attempts. Try again in a few minutes.", code="rate_limited", status_code=429)
    user = db.scalar(select(User).where(func.lower(User.email) == email))
    if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
        audit.record_now("auth.login", actor_email=email, request=request, outcome="failure", details={"reason": "bad_credentials"})
        raise Unauthorized("Incorrect email or password.")
    if not platform.get("local_login_enabled", db) and user.admin_role != "it_admin":
        audit.record_now("auth.login", actor=user, request=request, outcome="denied", details={"reason": "local_login_disabled"})
        raise Forbidden("Use campus sign-in.")
    if user.status != "active":
        audit.record_now("auth.login", actor=user, request=request, outcome="denied", details={"reason": "disabled"})
        raise Forbidden("This account is disabled. Contact the IT administrator.")
    # Clean up this user's expired sessions opportunistically.
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.expires_at < datetime.now(timezone.utc)))
    user.last_login_at = datetime.now(timezone.utc)
    audit.record(db, "auth.login", actor=user, request=request)
    db.commit()
    _start_session(db, user, request, response)
    return {"user": S.user(user)}


def _safe_next(path: str | None) -> str:
    return path if path and path.startswith("/") and not path.startswith("//") else "/"


@router.get("/oidc/start")
def oidc_start(next: str | None = None):
    if not oidc.enabled():
        raise NotFound("Campus sign-in is not configured.")
    try:
        url, cookie = oidc.start(_safe_next(next))
    except Exception as exc:  # noqa: BLE001 - IdP unreachable or misconfigured
        audit.record_now("auth.sso_login", outcome="failure", details={"reason": "discovery", "error": type(exc).__name__})
        return RedirectResponse("/login?error=sso_unavailable", status_code=302)
    resp = RedirectResponse(url, status_code=302)
    resp.set_cookie(oidc.STATE_COOKIE, cookie, max_age=oidc.STATE_TTL, httponly=True,
                    secure=get_settings().cookie_secure, samesite="lax", path="/api/auth/oidc")
    return resp


@router.get("/oidc/callback")
def oidc_callback(request: Request, code: str | None = None, state: str | None = None, error: str | None = None,
                  db: Session = Depends(get_db)):
    def fail(reason: str, email: str | None = None) -> RedirectResponse:
        audit.record_now("auth.sso_login", actor_email=email, request=request, outcome="failure", details={"reason": reason[:200]})
        r = RedirectResponse("/login?error=sso_failed", status_code=302)
        r.delete_cookie(oidc.STATE_COOKIE, path="/api/auth/oidc")
        return r

    if error or not code or not state:
        return fail(error or "missing_code")
    try:
        ident, next_path = oidc.finish(code, state, request.cookies.get(oidc.STATE_COOKIE))
    except oidc.SSOError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001 - token or key verification failed
        return fail(type(exc).__name__)

    user = db.scalar(select(User).where(User.external_id == ident.subject))
    if not user:
        # Link an existing account with the same (campus-verified) email, or create one.
        user = db.scalar(select(User).where(func.lower(User.email) == ident.email))
        if user:
            user.external_id = ident.subject
        else:
            user = User(email=ident.email, name=ident.name, password_hash=None, external_id=ident.subject,
                        auth_provider="oidc", campus_role=platform.get("default_campus_role", db))
            db.add(user)
            db.flush()
            create_personal_workspace(db, user)
            audit.record(db, "auth.register", actor=user, target_type="user", target_id=user.id, request=request, details={"via": "sso"})
    if user.status != "active":
        db.rollback()
        return fail("disabled", ident.email)
    # The identity provider is the source of truth for names, roles and departments.
    user.name = ident.name
    role = oidc.campus_role_for(ident.groups)
    if role:
        user.campus_role = role
    admin = oidc.admin_role_for(ident.groups)
    if admin and user.admin_role != "it_admin":
        user.admin_role = admin  # granted by group; revoking is done in the admin console
    if ident.org_unit_code:
        unit = db.scalar(select(OrgUnit).where(OrgUnit.code == ident.org_unit_code))
        if unit:
            user.org_unit_id = unit.id
    user.last_login_at = datetime.now(timezone.utc)
    audit.record(db, "auth.sso_login", actor=user, request=request, details={"groups": ident.groups[:20], "campus_role": user.campus_role})
    db.commit()
    resp = RedirectResponse(_safe_next(next_path), status_code=302)
    resp.delete_cookie(oidc.STATE_COOKIE, path="/api/auth/oidc")
    _start_session(db, user, request, resp)
    return resp


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, sess: AuthSession = Depends(current_session), db: Session = Depends(get_db)):
    audit.record(db, "auth.logout", actor=sess.user, request=request)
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
        if not user.password_hash:
            raise AppError("This account signs in through campus SSO; change the password there.")
        if not body.current_password or not verify_password(body.current_password, user.password_hash):
            raise Unauthorized("Current password is incorrect.")
        user.password_hash = hash_password(body.new_password)
        audit.record(db, "auth.password_changed", actor=user)
        # Sign out every other session.
        db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.id != sess.id))
    db.commit()
    return {"user": S.user(user)}
