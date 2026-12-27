import uuid

from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError, NotFound
from app.deps import current_user, workspace_member
from app.models import ROLES, Activity, BusinessProfile, Conversation, Document, Invoice, Membership, OrgUnit, Project, Source, User, Workspace
from app.services import activity, audit, retrieval
from app.services.documents import create_document
from app.services.examples import EXAMPLES
from app.services.insights import workspace_insights
from app.services.llm import get_llm
from app.services.permissions import hub_collection_ids, readable_file_clause, require_role, visible_documents_clause
from app.services.workflows import install_builtins

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


class WorkspaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)


class WorkspaceCreate(WorkspaceIn):
    kind: Literal["team", "course", "department", "research"] = "team"
    org_unit_id: uuid.UUID | None = None


# Who may create which kind of workspace (campus roles; IT admins may create any).
KIND_CREATORS = {
    "team": None,  # anyone
    "research": None,  # anyone; files default to private
    "course": ("faculty", "staff"),
    "department": ("staff",),
}


@router.get("")
def list_workspaces(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Workspace, Membership.role).join(Membership, Membership.workspace_id == Workspace.id)
        .where(Membership.user_id == user.id).order_by(Workspace.created_at)
    ).all()
    return [S.workspace(w, r) for w, r in rows]


@router.post("", status_code=201)
def create_workspace(body: WorkspaceCreate, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    allowed = KIND_CREATORS[body.kind]
    if allowed and user.campus_role not in allowed and user.admin_role != "it_admin":
        raise AppError(f"Your campus role can't create {body.kind} workspaces.", status_code=403, code="forbidden")
    if body.org_unit_id and not db.get(OrgUnit, body.org_unit_id):
        raise NotFound("Department not found.")
    ws = Workspace(
        name=body.name.strip(), kind=body.kind, created_by=user.id, description=(body.description or "").strip(),
        org_unit_id=body.org_unit_id or (user.org_unit_id if body.kind in ("course", "department") else None),
    )
    db.add(ws)
    db.flush()
    db.add(Membership(workspace_id=ws.id, user_id=user.id, role="owner"))
    install_builtins(db, ws.id)
    activity.record(db, ws.id, user.id, "created", "workspace", ws.id, f"created the workspace “{ws.name}”")
    audit.record(db, "workspace.create", actor=user, target_type="workspace", target_id=ws.id, workspace_id=ws.id, request=request, details={"kind": ws.kind})
    db.commit()
    return S.workspace(ws, "owner")


@router.get("/{workspace_id}")
def get_workspace(member: Membership = Depends(workspace_member)):
    return S.workspace(member.workspace, member.role)


@router.patch("/{workspace_id}")
def rename_workspace(body: WorkspaceIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    member.workspace.name = body.name.strip()
    if body.description is not None:
        member.workspace.description = body.description.strip()
    db.commit()
    return S.workspace(member.workspace, member.role)


@router.delete("/{workspace_id}", status_code=204)
def delete_workspace(request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "owner")
    if member.workspace.kind == "personal":
        raise AppError("Personal workspaces can't be deleted.")
    audit.record(db, "workspace.delete", actor=member.user, target_type="workspace", target_id=member.workspace_id,
                 request=request, details={"name": member.workspace.name, "kind": member.workspace.kind})
    db.delete(member.workspace)
    db.commit()


# ---------------------------------------------------------------- getting started


@router.get("/{workspace_id}/onboarding")
def onboarding(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Which first steps are done, worked out from what exists."""
    wid = member.workspace_id

    def some(query) -> bool:
        return db.scalar(query.limit(1)) is not None

    visible = select(Document.id).where(Document.workspace_id == wid, Document.is_template.is_(False), visible_documents_clause(member.user_id))
    return {
        "business": some(select(BusinessProfile.workspace_id).where(BusinessProfile.workspace_id == wid, BusinessProfile.status == "done")),
        # The page written from the business set-up is not content the person added.
        "content": some(visible.where(Document.id.not_in(select(BusinessProfile.page_id).where(BusinessProfile.workspace_id == wid, BusinessProfile.page_id.is_not(None))))) or some(select(Source.id).where(Source.workspace_id == wid, Source.kind == "file")),
        "asked": some(select(Conversation.id).where(Conversation.workspace_id == wid, Conversation.user_id == member.user_id)),
        "invoice": some(select(Invoice.id).where(Invoice.workspace_id == wid)),
        "team": some(select(Membership.id).join(Workspace).where(
            Workspace.kind != "personal", Workspace.id.in_(select(Membership.workspace_id).where(Membership.user_id == member.user_id)), Membership.user_id != member.user_id)),
        "ai": get_llm().generative,
    }


@router.post("/{workspace_id}/examples", status_code=201)
def add_examples(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    have = set(db.scalars(select(Document.title).where(Document.workspace_id == member.workspace_id)).all())
    made = [create_document(db, member, title=t, content_md=md) for t, md in EXAMPLES if t not in have]
    return {"created": len(made)}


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
def add_member(body: MemberIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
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
    audit.record(db, "member.add", actor=member.user, target_type="user", target_id=user.id, workspace_id=member.workspace_id,
                 request=request, details={"role": body.role})
    db.commit()
    return S.member(m)


class BulkMembersIn(BaseModel):
    emails: list[str] = Field(min_length=1, max_length=2000)
    role: str = "viewer"


@router.post("/{workspace_id}/members/bulk")
def add_members_bulk(body: BulkMembersIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Enrol a class list: emails one per entry. Unknown emails are reported, not created."""
    require_role(member, "admin")
    _check_role(body.role, member)
    if member.workspace.kind == "personal":
        raise AppError("Create a team workspace to collaborate with others.")
    wanted = list(dict.fromkeys(e.strip().lower() for e in body.emails if e.strip()))
    users = {u.email.lower(): u for u in db.scalars(select(User).where(func.lower(User.email).in_(wanted))).all()}
    existing = set(db.scalars(select(Membership.user_id).where(Membership.workspace_id == member.workspace_id)).all())
    added, already, unknown = [], [], []
    for e in wanted:
        u = users.get(e)
        if not u:
            unknown.append(e)
        elif u.id in existing:
            already.append(e)
        else:
            db.add(Membership(workspace_id=member.workspace_id, user_id=u.id, role=body.role))
            existing.add(u.id)
            added.append(e)
    if added:
        activity.record(db, member.workspace_id, member.user_id, "added", "member", None, f"added {len(added)} members as {body.role}")
        audit.record(db, "member.bulk_add", actor=member.user, target_type="workspace", target_id=member.workspace_id,
                     workspace_id=member.workspace_id, request=request, details={"role": body.role, "count": len(added)})
    db.commit()
    return {"added": added, "already_members": already, "unknown": unknown}


def _owners(db: Session, ws_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).where(Membership.workspace_id == ws_id, Membership.role == "owner")) or 0


@router.patch("/{workspace_id}/members/{member_id}")
def change_role(member_id: uuid.UUID, body: RoleIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    _check_role(body.role, member)
    target = db.get(Membership, member_id)
    if not target or target.workspace_id != member.workspace_id:
        raise NotFound("Member not found.")
    if target.role == "owner" and member.role != "owner":
        raise AppError("Only owners can change an owner's role.", status_code=403, code="forbidden")
    if target.role == "owner" and body.role != "owner" and _owners(db, member.workspace_id) <= 1:
        raise AppError("A workspace needs at least one owner.")
    audit.record(db, "member.role", actor=member.user, target_type="user", target_id=target.user_id, workspace_id=member.workspace_id,
                 request=request, details={"from": target.role, "to": body.role})
    target.role = body.role
    db.commit()
    return S.member(target)


@router.delete("/{workspace_id}/members/{member_id}", status_code=204)
def remove_member(member_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    target = db.get(Membership, member_id)
    if not target or target.workspace_id != member.workspace_id:
        raise NotFound("Member not found.")
    if target.id != member.id:  # anyone may leave; removing others needs admin
        require_role(member, "admin")
        if target.role == "owner" and member.role != "owner":
            raise AppError("Only owners can remove an owner.", status_code=403, code="forbidden")
    if target.role == "owner" and _owners(db, member.workspace_id) <= 1:
        raise AppError("A workspace needs at least one owner.")
    audit.record(db, "member.remove", actor=member.user, target_type="user", target_id=target.user_id, workspace_id=member.workspace_id,
                 request=request, details={"role": target.role, "self": target.id == member.id})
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
def search(
    q: str = Query(min_length=1, max_length=500), limit: int = Query(12, le=50), hub: bool = True,
    member: Membership = Depends(workspace_member), db: Session = Depends(get_db),
):
    """Campus search: title matches for documents/projects/files plus semantic passage matches over this
    workspace and (unless hub=false) the Knowledge Hub collections published to this user."""
    like = f"%{q.strip()}%"
    docs = db.scalars(
        select(Document)
        .where(Document.workspace_id == member.workspace_id, Document.title.ilike(like), visible_documents_clause(member.user_id))
        .order_by(Document.updated_at.desc()).limit(8)
    ).all()
    projects = db.scalars(select(Project).where(Project.workspace_id == member.workspace_id, Project.name.ilike(like)).limit(5)).all()
    files = db.scalars(
        select(Source).where(Source.workspace_id == member.workspace_id, Source.kind == "file", Source.title.ilike(like), readable_file_clause(member.user_id)).limit(5)
    ).all()
    hub_ids = hub_collection_ids(db, member.user) if hub else None
    hits = retrieval.search(db, member.workspace_id, member.user_id, q, k=limit, per_source_limit=2, hub_collection_ids=hub_ids)
    return {
        "documents": [S.document_summary(d) for d in docs],
        "projects": [S.project(p) for p in projects],
        "files": [S.source(s) for s in files],
        "passages": [h.citation(i) for i, h in enumerate(hits, 1)],
    }


@router.get("/{workspace_id}/insights")
def insights(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    return workspace_insights(db, member)
