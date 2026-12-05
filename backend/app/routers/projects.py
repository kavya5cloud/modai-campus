import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.db import get_db
from app.core.errors import NotFound
from app.deps import workspace_member
from app.models import Document, Folder, Membership, Project
from app.services import activity
from app.services.permissions import require_role, visible_documents_clause

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["projects"])


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    color: str = Field(default="slate", max_length=20)


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    color: str | None = Field(default=None, max_length=20)
    archived: bool | None = None


def _project(db: Session, member: Membership, project_id: uuid.UUID) -> Project:
    p = db.get(Project, project_id)
    if not p or p.workspace_id != member.workspace_id:
        raise NotFound("Project not found.")
    return p


@router.get("/projects")
def list_projects(include_archived: bool = False, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    counts = dict(
        db.execute(
            select(Document.project_id, func.count())
            .where(Document.workspace_id == member.workspace_id, Document.is_template.is_(False), visible_documents_clause(member.user_id))
            .group_by(Document.project_id)
        ).all()
    )
    q = select(Project).where(Project.workspace_id == member.workspace_id)
    if not include_archived:
        q = q.where(Project.archived.is_(False))
    return [S.project(p, counts.get(p.id, 0)) for p in db.scalars(q.order_by(Project.updated_at.desc())).all()]


@router.post("/projects", status_code=201)
def create_project(body: ProjectIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    p = Project(workspace_id=member.workspace_id, created_by=member.user_id, **body.model_dump())
    db.add(p)
    db.flush()
    activity.record(db, member.workspace_id, member.user_id, "created", "project", p.id, f"created project “{p.name}”")
    db.commit()
    return S.project(p, 0)


@router.get("/projects/{project_id}")
def get_project(project_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    return S.project(_project(db, member, project_id))


@router.patch("/projects/{project_id}")
def update_project(project_id: uuid.UUID, body: ProjectPatch, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    p = _project(db, member, project_id)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(p, k, v)
    db.commit()
    return S.project(p)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Deletes the project; its documents are kept and become unfiled."""
    require_role(member, "admin")
    db.delete(_project(db, member, project_id))
    db.commit()


# ---------------------------------------------------------------- folders


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    project_id: uuid.UUID | None = None
    parent_id: uuid.UUID | None = None


@router.get("/folders")
def list_folders(project_id: uuid.UUID | None = None, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    q = select(Folder).where(Folder.workspace_id == member.workspace_id)
    if project_id:
        q = q.where(Folder.project_id == project_id)
    return [
        {"id": str(f.id), "name": f.name, "project_id": str(f.project_id) if f.project_id else None, "parent_id": str(f.parent_id) if f.parent_id else None}
        for f in db.scalars(q.order_by(Folder.name)).all()
    ]


@router.post("/folders", status_code=201)
def create_folder(body: FolderIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    if body.project_id:
        _project(db, member, body.project_id)
    if body.parent_id:
        parent = db.get(Folder, body.parent_id)
        if not parent or parent.workspace_id != member.workspace_id:
            raise NotFound("Parent folder not found.")
    f = Folder(workspace_id=member.workspace_id, **body.model_dump())
    db.add(f)
    db.commit()
    return {"id": str(f.id), "name": f.name, "project_id": str(f.project_id) if f.project_id else None, "parent_id": str(f.parent_id) if f.parent_id else None}


@router.delete("/folders/{folder_id}", status_code=204)
def delete_folder(folder_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    f = db.get(Folder, folder_id)
    if not f or f.workspace_id != member.workspace_id:
        raise NotFound("Folder not found.")
    db.delete(f)
    db.commit()
