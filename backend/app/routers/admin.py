"""Admin console API.

IT administrators manage accounts, departments, models and policies. None of these endpoints return
document text, file contents or conversations: running the platform grants no access to its content.
Auditors can read the audit log.
"""

import csv
import io
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from cryptography.fernet import InvalidToken
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError, Conflict, NotFound
from app.core.security import hash_password
from app.deps import audit_reader, it_admin
from app.models import (
    ADMIN_ROLES,
    CAMPUS_ROLES,
    AuditEvent,
    AuthSession,
    Chunk,
    Collection,
    Conversation,
    Document,
    InferenceLog,
    Membership,
    OrgUnit,
    Source,
    User,
    Workspace,
)
from app.routers.auth import create_personal_workspace
from app.services import ai_connection, audit, platform
from app.services.llm import LLMError, environment_llm

router = APIRouter(prefix="/api/admin", tags=["admin"])


# ---------------------------------------------------------------- overview


def _percentile(values: list[int], p: float) -> int | None:
    if not values:
        return None
    values = sorted(values)
    return values[min(len(values) - 1, int(round(p * (len(values) - 1))))]


@router.get("/overview")
def overview(admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    day, week = now - timedelta(days=1), now - timedelta(days=7)
    users_by_role = dict(db.execute(select(User.campus_role, func.count()).where(User.status == "active").group_by(User.campus_role)).all())
    ws_by_kind = dict(db.execute(select(Workspace.kind, func.count()).group_by(Workspace.kind)).all())
    chat = db.execute(
        select(InferenceLog.latency_ms, InferenceLog.first_token_ms, InferenceLog.ok)
        .where(InferenceLog.kind == "chat", InferenceLog.created_at >= day)
    ).all()
    embed_count = db.scalar(select(func.count()).where(InferenceLog.kind == "embed", InferenceLog.created_at >= day)) or 0
    ok = [r for r in chat if r.ok]
    return {
        "users": {
            "total": db.scalar(select(func.count()).select_from(User)) or 0,
            "active_7d": db.scalar(select(func.count()).where(User.last_login_at >= week)) or 0,
            "disabled": db.scalar(select(func.count()).where(User.status != "active")) or 0,
            "by_role": users_by_role,
        },
        "workspaces": {"total": sum(ws_by_kind.values()), "by_kind": ws_by_kind},
        "knowledge": {
            "files": db.scalar(select(func.count()).where(Source.kind == "file")) or 0,
            "documents": db.scalar(select(func.count()).where(Document.deleted_at.is_(None))) or 0,
            "chunks": db.scalar(select(func.count()).select_from(Chunk)) or 0,
            "storage_bytes": int(db.scalar(select(func.coalesce(func.sum(Source.size_bytes), 0))) or 0),
            "failed": db.scalar(select(func.count()).where(Source.status == "failed")) or 0,
            "pending": db.scalar(select(func.count()).where(Source.status.in_(("pending", "processing")))) or 0,
            "hub_collections": db.scalar(select(func.count()).where(Collection.published.is_(True))) or 0,
        },
        "ai": {
            "conversations_7d": db.scalar(select(func.count()).where(Conversation.created_at >= week)) or 0,
            "answers_24h": len(chat),
            "errors_24h": len(chat) - len(ok),
            "latency_p50_ms": _percentile([r.latency_ms for r in ok], 0.5),
            "latency_p95_ms": _percentile([r.latency_ms for r in ok], 0.95),
            "first_token_p50_ms": _percentile([r.first_token_ms for r in ok if r.first_token_ms is not None], 0.5),
            "embeddings_24h": embed_count,
        },
    }


@router.get("/inference")
def inference_series(hours: int = Query(24, ge=1, le=24 * 14), admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    """Hourly answer count and median latency, for the admin chart."""
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    bucket = func.date_trunc("hour", InferenceLog.created_at)
    rows = db.execute(
        select(bucket.label("h"), func.count().label("n"), func.percentile_cont(0.5).within_group(InferenceLog.latency_ms).label("p50"))
        .where(InferenceLog.kind == "chat", InferenceLog.created_at >= since).group_by("h").order_by("h")
    ).all()
    return [{"hour": r.h.isoformat(), "answers": r.n, "p50_ms": int(r.p50) if r.p50 is not None else None} for r in rows]


# ---------------------------------------------------------------- users


class UserCreate(BaseModel):
    email: CampusEmail
    name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=8, max_length=200)
    campus_role: str = "student"
    admin_role: str = "none"
    org_unit_id: uuid.UUID | None = None


class UserPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    campus_role: str | None = None
    admin_role: str | None = None
    org_unit_id: uuid.UUID | None = None
    clear_org_unit: bool = False
    status: str | None = None
    new_password: str | None = Field(default=None, min_length=8, max_length=200)


def _check_roles(campus_role: str | None, admin_role: str | None) -> None:
    if campus_role is not None and campus_role not in CAMPUS_ROLES:
        raise AppError(f"Campus role must be one of {', '.join(CAMPUS_ROLES)}.")
    if admin_role is not None and admin_role not in ADMIN_ROLES:
        raise AppError(f"Admin role must be one of {', '.join(ADMIN_ROLES)}.")


def _unit(db: Session, unit_id: uuid.UUID | None) -> OrgUnit | None:
    if unit_id is None:
        return None
    unit = db.get(OrgUnit, unit_id)
    if not unit:
        raise NotFound("Department not found.")
    return unit


@router.get("/users")
def list_users(
    q: str | None = None, campus_role: str | None = None, admin_role: str | None = None, status: str | None = None,
    org_unit_id: uuid.UUID | None = None, limit: int = Query(100, le=500), offset: int = 0,
    admin: User = Depends(it_admin), db: Session = Depends(get_db),
):
    query = select(User)
    if q:
        query = query.where(or_(User.email.ilike(f"%{q}%"), User.name.ilike(f"%{q}%")))
    if campus_role:
        query = query.where(User.campus_role == campus_role)
    if admin_role:
        query = query.where(User.admin_role == admin_role)
    if status:
        query = query.where(User.status == status)
    if org_unit_id:
        query = query.where(User.org_unit_id == org_unit_id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(query.order_by(User.created_at.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [S.user_admin(u) for u in rows]}


@router.post("/users", status_code=201)
def create_user(body: UserCreate, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    _check_roles(body.campus_role, body.admin_role)
    email = body.email.lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise Conflict("An account with this email already exists.")
    unit = _unit(db, body.org_unit_id)
    u = User(email=email, name=body.name.strip(), password_hash=hash_password(body.password), campus_role=body.campus_role,
             admin_role=body.admin_role, org_unit_id=unit.id if unit else None)
    db.add(u)
    db.flush()
    create_personal_workspace(db, u)
    audit.record(db, "admin.user_created", actor=admin, target_type="user", target_id=u.id, request=request,
                 details={"email": email, "campus_role": u.campus_role, "admin_role": u.admin_role})
    db.commit()
    return S.user_admin(u)


@router.patch("/users/{user_id}")
def update_user(user_id: uuid.UUID, body: UserPatch, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    _check_roles(body.campus_role, body.admin_role)
    u = db.get(User, user_id)
    if not u:
        raise NotFound("User not found.")
    changes: dict = {}
    if body.name:
        changes["name"] = [u.name, body.name.strip()]
        u.name = body.name.strip()
    if body.campus_role and body.campus_role != u.campus_role:
        changes["campus_role"] = [u.campus_role, body.campus_role]
        u.campus_role = body.campus_role
    if body.admin_role and body.admin_role != u.admin_role:
        if u.id == admin.id and body.admin_role != "it_admin":
            raise AppError("You can't remove your own administrator role. Ask another IT administrator.")
        changes["admin_role"] = [u.admin_role, body.admin_role]
        u.admin_role = body.admin_role
    if body.clear_org_unit:
        changes["org_unit_id"] = [str(u.org_unit_id) if u.org_unit_id else None, None]
        u.org_unit_id = None
    elif body.org_unit_id:
        unit = _unit(db, body.org_unit_id)
        changes["org_unit_id"] = [str(u.org_unit_id) if u.org_unit_id else None, str(unit.id)]
        u.org_unit_id = unit.id
    if body.status and body.status != u.status:
        if body.status not in ("active", "disabled"):
            raise AppError("Status must be active or disabled.")
        if u.id == admin.id:
            raise AppError("You can't disable your own account.")
        changes["status"] = [u.status, body.status]
        u.status = body.status
        if body.status == "disabled":
            db.execute(delete(AuthSession).where(AuthSession.user_id == u.id))  # sign out everywhere now
    if body.new_password:
        u.password_hash = hash_password(body.new_password)
        db.execute(delete(AuthSession).where(AuthSession.user_id == u.id))
        changes["password"] = "reset"
    if changes:
        audit.record(db, "admin.user_updated", actor=admin, target_type="user", target_id=u.id, request=request, details=changes)
    db.commit()
    return S.user_admin(u)


# ---------------------------------------------------------------- departments


class OrgUnitIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    code: str | None = Field(default=None, max_length=50)
    parent_id: uuid.UUID | None = None


def _unit_out(u: OrgUnit, members: int = 0, workspaces: int = 0) -> dict:
    return {"id": str(u.id), "name": u.name, "code": u.code, "parent_id": str(u.parent_id) if u.parent_id else None,
            "members": members, "workspaces": workspaces, "created_at": u.created_at.isoformat()}


@router.get("/org-units")
def list_units(admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    members = dict(db.execute(select(User.org_unit_id, func.count()).group_by(User.org_unit_id)).all())
    spaces = dict(db.execute(select(Workspace.org_unit_id, func.count()).group_by(Workspace.org_unit_id)).all())
    return [_unit_out(u, members.get(u.id, 0), spaces.get(u.id, 0)) for u in db.scalars(select(OrgUnit).order_by(OrgUnit.name)).all()]


def _check_parent(db: Session, unit_id: uuid.UUID | None, parent_id: uuid.UUID | None) -> None:
    seen = {unit_id}
    while parent_id:
        if parent_id in seen:
            raise AppError("A department can't be inside itself.")
        seen.add(parent_id)
        parent = _unit(db, parent_id)
        parent_id = parent.parent_id


@router.post("/org-units", status_code=201)
def create_unit(body: OrgUnitIn, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    code = (body.code or "").strip() or None
    if code and db.scalar(select(OrgUnit).where(OrgUnit.code == code)):
        raise Conflict("Another department uses that code.")
    _check_parent(db, None, body.parent_id)
    u = OrgUnit(name=body.name.strip(), code=code, parent_id=body.parent_id)
    db.add(u)
    db.flush()
    audit.record(db, "admin.org_unit_created", actor=admin, target_type="org_unit", target_id=u.id, request=request, details={"name": u.name})
    db.commit()
    return _unit_out(u)


@router.patch("/org-units/{unit_id}")
def update_unit(unit_id: uuid.UUID, body: OrgUnitIn, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    u = _unit(db, unit_id)
    code = (body.code or "").strip() or None
    if code and db.scalar(select(OrgUnit).where(OrgUnit.code == code, OrgUnit.id != u.id)):
        raise Conflict("Another department uses that code.")
    _check_parent(db, u.id, body.parent_id)
    u.name, u.code, u.parent_id = body.name.strip(), code, body.parent_id
    audit.record(db, "admin.org_unit_updated", actor=admin, target_type="org_unit", target_id=u.id, request=request, details={"name": u.name})
    db.commit()
    return _unit_out(u)


@router.delete("/org-units/{unit_id}", status_code=204)
def delete_unit(unit_id: uuid.UUID, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    u = _unit(db, unit_id)
    audit.record(db, "admin.org_unit_deleted", actor=admin, target_type="org_unit", target_id=u.id, request=request, details={"name": u.name})
    db.delete(u)
    db.commit()


# ---------------------------------------------------------------- workspaces (metadata only)


@router.get("/workspaces")
def list_workspaces(kind: str | None = None, q: str | None = None, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    members = func.count(Membership.id)
    query = (
        select(Workspace, members.label("members"))
        .outerjoin(Membership, Membership.workspace_id == Workspace.id)
        .group_by(Workspace.id).order_by(Workspace.created_at.desc()).limit(500)
    )
    if kind:
        query = query.where(Workspace.kind == kind)
    if q:
        query = query.where(Workspace.name.ilike(f"%{q}%"))
    return [{**S.workspace(w), "members": n} for w, n in db.execute(query).all()]


# ---------------------------------------------------------------- audit


def _audit_query(action, actor, outcome, workspace_id, since, until):
    query = select(AuditEvent)
    if action:
        query = query.where(AuditEvent.action.like(f"{action}%"))
    if actor:
        query = query.where(AuditEvent.actor_email.ilike(f"%{actor}%"))
    if outcome:
        query = query.where(AuditEvent.outcome == outcome)
    if workspace_id:
        query = query.where(AuditEvent.workspace_id == workspace_id)
    if since:
        query = query.where(AuditEvent.created_at >= since)
    if until:
        query = query.where(AuditEvent.created_at < until)
    return query


def _event(e: AuditEvent) -> dict:
    return {
        "id": str(e.id), "created_at": e.created_at.isoformat(), "actor_id": str(e.actor_id) if e.actor_id else None,
        "actor_email": e.actor_email, "action": e.action, "target_type": e.target_type, "target_id": e.target_id,
        "workspace_id": str(e.workspace_id) if e.workspace_id else None, "ip": e.ip, "outcome": e.outcome, "details": e.details,
    }


@router.get("/audit")
def list_audit(
    action: str | None = None, actor: str | None = None, outcome: str | None = None, workspace_id: uuid.UUID | None = None,
    since: datetime | None = None, until: datetime | None = None, limit: int = Query(100, le=500), offset: int = 0,
    reader: User = Depends(audit_reader), db: Session = Depends(get_db),
):
    query = _audit_query(action, actor, outcome, workspace_id, since, until)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(query.order_by(AuditEvent.created_at.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [_event(e) for e in rows]}


@router.get("/audit/export")
def export_audit(
    request: Request, action: str | None = None, actor: str | None = None, outcome: str | None = None,
    since: datetime | None = None, until: datetime | None = None,
    reader: User = Depends(audit_reader), db: Session = Depends(get_db),
):
    rows = db.scalars(_audit_query(action, actor, outcome, None, since, until).order_by(AuditEvent.created_at).limit(100_000)).all()
    audit.record(db, "admin.audit_exported", actor=reader, request=request, details={"rows": len(rows)})
    db.commit()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["time", "actor", "action", "outcome", "target_type", "target_id", "workspace_id", "ip", "details"])
    for e in rows:
        w.writerow([e.created_at.isoformat(), e.actor_email or "", e.action, e.outcome, e.target_type or "", e.target_id or "",
                    str(e.workspace_id or ""), e.ip or "", e.details])
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="modai-audit.csv"'})


# ---------------------------------------------------------------- settings


class SettingsPatch(BaseModel):
    changes: dict


@router.get("/settings")
def get_settings_(admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    s = get_settings()
    return {
        "settings": platform.all_settings(db),
        # Infrastructure, set in .env by the operator; shown read-only.
        "environment": {
            "public_url": s.public_url, "llm_provider": s.llm_provider, "model_server": s.modai_base_url,
            "default_model": s.modai_model, "embedding_provider": s.embedding_provider, "embedding_model": s.embedding_model,
            "embedding_dim": s.embedding_dim, "allow_external_ai": s.allow_external_ai, "storage_backend": s.storage_backend,
            "sso_configured": bool(s.oidc_issuer and s.oidc_client_id), "sso_issuer": s.oidc_issuer,
            "max_upload_mb": s.max_upload_mb,
        },
    }


@router.patch("/settings")
def update_settings(body: SettingsPatch, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    before = platform.all_settings(db)
    try:
        after = platform.update(db, body.changes, admin.id)
    except ValueError as exc:
        raise AppError(str(exc)) from exc
    diff = {k: [before[k], after[k]] for k in body.changes if before.get(k) != after.get(k)}
    if diff:
        audit.record(db, "admin.settings_changed", actor=admin, request=request, details=diff)
    db.commit()
    platform.invalidate()
    return {"settings": after}


# ---------------------------------------------------------------- AI connection


class ConnectionIn(BaseModel):
    provider: Literal["anthropic", "openai_compatible"]
    base_url: str = Field(default="", max_length=300)
    model: str = Field(min_length=1, max_length=200)
    api_key: str = Field(default="", max_length=500)  # empty: keep the one already saved


def _connection_out(db: Session) -> dict:
    c = ai_connection.stored(db)
    env = environment_llm()
    return {
        "connected": {"provider": c["provider"], "base_url": c["base_url"], "model": c["model"], "has_key": bool(c["key"])} if c else None,
        "working": bool(c and ai_connection.active()),
        "environment": env.name, "external_allowed": ai_connection.external_allowed(), "default_model": get_settings().anthropic_model,
    }


@router.get("/ai-connection")
def get_connection(admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    return _connection_out(db)


@router.put("/ai-connection")
def put_connection(body: ConnectionIn, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    """Try the model first, and only save a connection that answers."""
    base_url, model, api_key = ai_connection.check_address(body.provider, body.base_url), body.model.strip(), body.api_key.strip()
    before = ai_connection.stored(db)
    if not api_key and before and (before["provider"], before["base_url"]) == (body.provider, base_url):
        # A saved key is only ever reused for the address it was entered for.
        try:
            api_key = ai_connection.key_of(before)
        except InvalidToken:
            api_key = ""
    if body.provider == "anthropic" and not api_key:
        raise AppError("Enter an API key.")
    ai_connection.check_can_store(api_key)
    try:
        ai_connection.build(body.provider, base_url, model, api_key).complete("Reply with one word.", [{"role": "user", "content": "Say ready."}], 1024)
    except LLMError as exc:
        raise AppError(f"That didn't work. {exc}", code="ai_test_failed") from exc
    ai_connection.save(db, provider=body.provider, base_url=base_url, model=model, api_key=api_key, actor_id=admin.id)
    audit.record(db, "admin.ai_connected", actor=admin, request=request, details={"provider": body.provider, "address": base_url, "model": model})
    db.commit()
    ai_connection.invalidate()
    return _connection_out(db)


@router.delete("/ai-connection")
def delete_connection(request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    if ai_connection.remove(db):
        audit.record(db, "admin.ai_disconnected", actor=admin, request=request)
    db.commit()
    ai_connection.invalidate()
    return _connection_out(db)


# ---------------------------------------------------------------- local models


class ModelPull(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class ModelActivate(BaseModel):
    name: str = Field(default="", max_length=200)  # empty: back to the MODAI_MODEL default


@router.get("/models")
def list_models(admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    from app.services import model_registry as mr

    s = get_settings()
    try:
        models, reachable = mr.installed(), True
    except Exception:  # noqa: BLE001
        models, reachable = [], False
    return {
        "reachable": reachable,
        "installed": models,
        "loaded": mr.loaded() if reachable else [],
        "chat_model": platform.get("chat_model", db) or s.modai_model,
        "default_chat_model": s.modai_model,
        "embedding": {"provider": s.embedding_provider, "model": s.embedding_model, "dim": s.embedding_dim},
        "catalogue": mr.CATALOGUE,
        "pulls": mr.progress(),
    }


@router.post("/models/pull", status_code=202)
def pull_model(body: ModelPull, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    from app.services import model_registry as mr
    from app.services import tasks

    name = body.name.strip()
    if not mr.valid_name(name):
        raise AppError("That doesn't look like a model name (for example granite3.3:8b).")
    audit.record(db, "model.pull", actor=admin, target_type="model", target_id=name, request=request)
    db.commit()
    mr.set_progress(name, {"status": "queued", "completed": 0, "total": 0, "done": False})
    tasks.enqueue("app.services.model_registry.pull", name, timeout=6 * 3600)
    return {"status": "queued", "name": name}


@router.put("/models/active")
def activate_model(body: ModelActivate, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    from app.services import model_registry as mr

    name = body.name.strip()
    if name:
        try:
            names = {m["name"] for m in mr.installed()}
        except Exception:  # noqa: BLE001
            raise AppError("The model server is not reachable.", status_code=503, code="model_server_down")
        if name not in names:
            raise AppError(f"{name} isn't installed yet. Download it first.")
    before = platform.get("chat_model", db)
    platform.update(db, {"chat_model": name}, admin.id)
    audit.record(db, "model.activate", actor=admin, target_type="model", target_id=name or "default", request=request,
                 details={"from": before or "default", "to": name or "default"})
    db.commit()
    return {"chat_model": name or get_settings().modai_model}


@router.delete("/models/{name:path}", status_code=204)
def delete_model(name: str, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    from app.services import model_registry as mr

    s = get_settings()
    if name in {platform.get("chat_model", db) or s.modai_model, s.embedding_model}:
        raise AppError("That model is in use. Switch to another model first.")
    try:
        mr.delete(name)
    except LookupError:
        raise NotFound("Model not found.")
    audit.record(db, "model.delete", actor=admin, target_type="model", target_id=name, request=request)
    db.commit()
