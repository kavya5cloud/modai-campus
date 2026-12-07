import uuid

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError, NotFound
from app.deps import current_user, workspace_member
from app.models import ROLES, Activity, Document, Membership, Project, Source, User, Workspace
from app.services import activity, retrieval
from app.services.insights import workspace_insights
from app.services.permissions import require_role, visible_documents_clause
from app.services.workflows import install_builtins

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


class WorkspaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)


@router.get("")
def list_workspaces(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Workspace, Membership.role).join(Membership, Membership.workspace_id == Workspace.id)
        .where(Membership.user_id == user.id).order_by(Workspace.created_at)
    ).all()
    return [S.workspace(w, r) for w, r in rows]


@router.post("", status_code=201)
def create_workspace(body: WorkspaceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ws = Workspace(name=body.name.strip(), kind="team", created_by=user.id)
    db.add(ws)
    db.flush()
    db.add(Membership(workspace_id=ws.id, user_id=user.id, role="owner"))
    install_builtins(db, ws.id)
    activity.record(db, ws.id, user.id, "created", "workspace", ws.id, f"created the workspace “{ws.name}”")
    db.commit()
    return S.workspace(ws, "owner")


@router.get("/{workspace_id}")
def get_workspace(member: Membership = Depends(workspace_member)):
    return S.workspace(member.workspace, member.role)


@router.patch("/{workspace_id}")
def rename_workspace(body: WorkspaceIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    member.workspace.name = body.name.strip()
    db.commit()
    return S.workspace(member.workspace, member.role)


@router.delete("/{workspace_id}", status_code=204)
def delete_workspace(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "owner")
    if member.workspace.kind == "personal":
        raise AppError("Personal workspaces can't be deleted.")
    db.delete(member.workspace)
    db.commit()


# ---------------------------------------------------------------- members


class MemberIn(BaseModel):
    email: CampusEmail
    role: str = "editor"


class RoleIn(BaseModel):
    role: str


def _check_role(role: str, actor: Membership) -> None:
    if role not in ROLES:
        raise AppError(f"Role must be one of {', '.join(ROLES)}.")
    if role == "owner" and actor.role != "owner":
        raise AppError("Only owners can grant the owner role.", status_code=403, code="forbidden")


@router.get("/{workspace_id}/members")
def list_members(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    rows = db.scalars(select(Membership).where(Membership.workspace_id == member.workspace_id).order_by(Membership.created_at)).all()
    return [S.member(m) for m in rows]


@router.post("/{workspace_id}/members", status_code=201)
def add_member(body: MemberIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    _check_role(body.role, member)
    if member.workspace.kind == "personal":
        raise AppError("Create a team workspace to collaborate with others.")
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    if not user:
        raise NotFound("No MODAI account uses that email. Ask them to sign up, then add them.")
    if db.scalar(select(Membership).where(Membership.workspace_id == member.workspace_id, Membership.user_id == user.id)):
        raise AppError("They're already a member.", code="conflict", status_code=409)
    m = Membership(workspace_id=member.workspace_id, user_id=user.id, role=body.role)
    db.add(m)
    activity.record(db, member.workspace_id, member.user_id, "added", "member", user.id, f"added {user.name} as {body.role}")
    db.commit()
    return S.member(m)


def _owners(db: Session, ws_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).where(Membership.workspace_id == ws_id, Membership.role == "owner")) or 0


@router.patch("/{workspace_id}/members/{member_id}")
def change_role(member_id: uuid.UUID, body: RoleIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    _check_role(body.role, member)
    target = db.get(Membership, member_id)
    if not target or target.workspace_id != member.workspace_id:
        raise NotFound("Member not found.")
    if target.role == "owner" and member.role != "owner":
        raise AppError("Only owners can change an owner's role.", status_code=403, code="forbidden")
    if target.role == "owner" and body.role != "owner" and _owners(db, member.workspace_id) <= 1:
        raise AppError("A workspace needs at least one owner.")
    target.role = body.role
    db.commit()
    return S.member(target)


@router.delete("/{workspace_id}/members/{member_id}", status_code=204)
def remove_member(member_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    target = db.get(Membership, member_id)
    if not target or target.workspace_id != member.workspace_id:
        raise NotFound("Member not found.")
    if target.id != member.id:  # anyone may leave; removing others needs admin
        require_role(member, "admin")
        if target.role == "owner" and member.role != "owner":
            raise AppError("Only owners can remove an owner.", status_code=403, code="forbidden")
    if target.role == "owner" and _owners(db, member.workspace_id) <= 1:
        raise AppError("A workspace needs at least one owner.")
    db.delete(target)
    db.commit()


# ---------------------------------------------------------------- activity, search, insights


@router.get("/{workspace_id}/activity")
def activity_feed(limit: int = Query(30, le=100), member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    # Hide activity about documents the user can't see.
    q = (
        select(Activity)
        .outerjoin(Document, (Activity.object_type == "document") & (Document.id == Activity.object_id))
        .where(Activity.workspace_id == member.workspace_id)
        .where(or_(Activity.object_type != "document", visible_documents_clause(member.user_id)))
        .order_by(Activity.created_at.desc())
        .limit(limit)
    )
    return [S.activity(a) for a in db.scalars(q).all()]


@router.get("/{workspace_id}/search")
def search(q: str = Query(min_length=1, max_length=500), limit: int = Query(12, le=50), member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Unified search: title matches for documents/projects/files plus semantic passage matches."""
    like = f"%{q.strip()}%"
    docs = db.scalars(
        select(Document)
        .where(Document.workspace_id == member.workspace_id, Document.title.ilike(like), visible_documents_clause(member.user_id))
        .order_by(Document.updated_at.desc()).limit(8)
    ).all()
    projects = db.scalars(select(Project).where(Project.workspace_id == member.workspace_id, Project.name.ilike(like)).limit(5)).all()
    files = db.scalars(
        select(Source).where(Source.workspace_id == member.workspace_id, Source.kind == "file", Source.title.ilike(like)).limit(5)
    ).all()
    hits = retrieval.search(db, member.workspace_id, member.user_id, q, k=limit, per_source_limit=2)
    return {
        "documents": [S.document_summary(d) for d in docs],
        "projects": [S.project(p) for p in projects],
        "files": [S.source(s) for s in files],
        "passages": [h.citation(i) for i, h in enumerate(hits, 1)],
    }


@router.get("/{workspace_id}/insights")
def insights(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    return workspace_insights(db, member)
