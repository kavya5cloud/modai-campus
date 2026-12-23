import uuid
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError, NotFound
from app.deps import workspace_member
from app.models import Comment, Document, DocumentShare, DocumentVersion, Folder, Membership, Project, User
from app.services import activity, pdf, tasks
from app.services.documents import (
    BUILTIN_TEMPLATES,
    create_document,
    restore_version,
    save_named_version,
    update_document,
)
from app.services.insights import document_gaps, related_sources
from app.services.permissions import document_permission, require_document, require_role, visible_documents_clause

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["documents"])


class DocumentIn(BaseModel):
    title: str = Field(default="Untitled", max_length=500)
    content_md: str = ""
    content_json: dict | None = None
    project_id: uuid.UUID | None = None
    folder_id: uuid.UUID | None = None
    visibility: Literal["workspace", "private"] = "workspace"
    template: str | None = None  # builtin template key or a template document id
    is_template: bool = False
    icon: str | None = Field(default=None, max_length=16)


class DocumentPatch(BaseModel):
    base_version: int | None = None
    title: str | None = Field(default=None, max_length=500)
    content_json: dict | None = None
    content_md: str | None = None
    icon: str | None = Field(default=None, max_length=16)


class MoveIn(BaseModel):
    project_id: uuid.UUID | None = None
    folder_id: uuid.UUID | None = None


def _check_location(db: Session, member: Membership, project_id, folder_id) -> None:
    if project_id:
        p = db.get(Project, project_id)
        if not p or p.workspace_id != member.workspace_id:
            raise NotFound("Project not found.")
    if folder_id:
        f = db.get(Folder, folder_id)
        if not f or f.workspace_id != member.workspace_id:
            raise NotFound("Folder not found.")


@router.get("/templates")
def list_templates(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    custom = db.scalars(
        select(Document).where(Document.workspace_id == member.workspace_id, Document.is_template.is_(True), visible_documents_clause(member.user_id))
    ).all()
    return {
        "builtin": [{k: t[k] for k in ("key", "title", "icon", "description")} for t in BUILTIN_TEMPLATES],
        "custom": [S.document_summary(d) for d in custom],
    }


@router.get("/documents")
def list_documents(
    project_id: uuid.UUID | None = None,
    folder_id: uuid.UUID | None = None,
    unfiled: bool = False,
    q: str | None = None,
    sort: Literal["updated", "created", "title"] = "updated",
    limit: int = Query(100, le=500),
    member: Membership = Depends(workspace_member),
    db: Session = Depends(get_db),
):
    query = select(Document).where(
        Document.workspace_id == member.workspace_id, Document.is_template.is_(False), visible_documents_clause(member.user_id)
    )
    if project_id:
        query = query.where(Document.project_id == project_id)
    if folder_id:
        query = query.where(Document.folder_id == folder_id)
    if unfiled:
        query = query.where(Document.project_id.is_(None))
    if q:
        query = query.where(Document.title.ilike(f"%{q}%"))
    order = {"updated": Document.updated_at.desc(), "created": Document.created_at.desc(), "title": func.lower(Document.title)}[sort]
    return [S.document_summary(d) for d in db.scalars(query.order_by(order).limit(limit)).all()]


@router.post("/documents", status_code=201)
def new_document(body: DocumentIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    _check_location(db, member, body.project_id, body.folder_id)
    title, md, js, icon = body.title, body.content_md, body.content_json, body.icon
    if body.template:
        builtin = next((t for t in BUILTIN_TEMPLATES if t["key"] == body.template), None)
        if builtin:
            md, js = builtin["content_md"], None
            icon = icon or builtin["icon"]
            if title == "Untitled":
                title = builtin["title"]
        else:
            try:
                tpl = require_document(db, uuid.UUID(body.template), member, "view")
            except ValueError as exc:
                raise NotFound("Template not found.") from exc
            md, js, icon = tpl.content_md, tpl.content_json, icon or tpl.icon
    doc = create_document(
        db, member, title=title, content_md=md, content_json=js, project_id=body.project_id, folder_id=body.folder_id,
        visibility=body.visibility, is_template=body.is_template, icon=icon,
    )
    return S.document(doc, "manage")


@router.get("/documents/{document_id}")
def get_document(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member)
    return S.document(doc, document_permission(db, doc, member))


@router.patch("/documents/{document_id}")
def save_document(document_id: uuid.UUID, body: DocumentPatch, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "edit")
    doc = update_document(
        db, doc, member, base_version=body.base_version, title=body.title, content_json=body.content_json,
        content_md=body.content_md, icon=body.icon,
    )
    return {"id": str(doc.id), "version": doc.version, "updated_at": doc.updated_at.isoformat(), "title": doc.title}


@router.post("/documents/{document_id}/move")
def move_document(document_id: uuid.UUID, body: MoveIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "edit")
    _check_location(db, member, body.project_id, body.folder_id)
    doc.project_id, doc.folder_id = body.project_id, body.folder_id
    db.commit()
    return S.document_summary(doc)


@router.post("/documents/{document_id}/duplicate", status_code=201)
def duplicate_document(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    src = require_document(db, document_id, member, "view")
    doc = create_document(
        db, member, title=f"{src.title} (copy)", content_md=src.content_md, content_json=src.content_json,
        project_id=src.project_id, folder_id=src.folder_id, icon=src.icon,
    )
    return S.document(doc, "manage")


@router.delete("/documents/{document_id}", status_code=204)
def delete_document(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "manage")
    doc.deleted_at = datetime.now(timezone.utc)
    activity.record(db, doc.workspace_id, member.user_id, "deleted", "document", doc.id, f"deleted “{doc.title}”")
    db.commit()
    tasks.enqueue("app.services.ingestion.index_document", str(doc.id))  # removes it from the index


# ---------------------------------------------------------------- versions


class VersionIn(BaseModel):
    label: str = Field(min_length=1, max_length=200)


@router.get("/documents/{document_id}/pdf")
def document_pdf(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member)
    try:
        data = pdf.from_markdown(doc.title or "Untitled", doc.content_md or "", f"{member.workspace.name} · Version {doc.version} · {doc.updated_at:%d %B %Y}")
    except pdf.PDFError as exc:
        raise AppError(str(exc)) from exc
    return Response(data, media_type="application/pdf", headers=pdf.headers(doc.title))


@router.get("/documents/{document_id}/versions")
def list_versions(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_document(db, document_id, member)
    rows = db.scalars(select(DocumentVersion).where(DocumentVersion.document_id == document_id).order_by(DocumentVersion.version.desc())).all()
    return [S.version(v) for v in rows]


@router.post("/documents/{document_id}/versions", status_code=201)
def name_version(document_id: uuid.UUID, body: VersionIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "edit")
    return S.version(save_named_version(db, doc, member, body.label))


def _version(db: Session, document_id: uuid.UUID, version_id: uuid.UUID) -> DocumentVersion:
    v = db.get(DocumentVersion, version_id)
    if not v or v.document_id != document_id:
        raise NotFound("Version not found.")
    return v


@router.get("/documents/{document_id}/versions/{version_id}")
def get_version(document_id: uuid.UUID, version_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_document(db, document_id, member)
    return S.version(_version(db, document_id, version_id), full=True)


@router.post("/documents/{document_id}/versions/{version_id}/restore")
def restore(document_id: uuid.UUID, version_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "edit")
    doc = restore_version(db, doc, member, _version(db, document_id, version_id))
    return S.document(doc, document_permission(db, doc, member))


# ---------------------------------------------------------------- comments


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=10000)
    anchor_text: str | None = Field(default=None, max_length=2000)
    parent_id: uuid.UUID | None = None


class CommentPatch(BaseModel):
    body: str | None = Field(default=None, min_length=1, max_length=10000)
    resolved: bool | None = None


@router.get("/documents/{document_id}/comments")
def list_comments(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_document(db, document_id, member)
    rows = db.scalars(select(Comment).where(Comment.document_id == document_id).order_by(Comment.created_at)).all()
    return [S.comment(c) for c in rows]


@router.post("/documents/{document_id}/comments", status_code=201)
def add_comment(document_id: uuid.UUID, body: CommentIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "comment")
    if body.parent_id:
        parent = db.get(Comment, body.parent_id)
        if not parent or parent.document_id != doc.id:
            raise NotFound("Comment not found.")
    c = Comment(document_id=doc.id, user_id=member.user_id, **body.model_dump())
    db.add(c)
    activity.record(db, doc.workspace_id, member.user_id, "commented", "document", doc.id, f"commented on “{doc.title}”")
    db.commit()
    db.refresh(c)
    return S.comment(c)


@router.patch("/documents/{document_id}/comments/{comment_id}")
def update_comment(document_id: uuid.UUID, comment_id: uuid.UUID, body: CommentPatch, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "comment")
    c = db.get(Comment, comment_id)
    if not c or c.document_id != doc.id:
        raise NotFound("Comment not found.")
    if body.body is not None:
        if c.user_id != member.user_id:
            raise AppError("You can only edit your own comments.", status_code=403, code="forbidden")
        c.body = body.body
    if body.resolved is not None:
        c.resolved = body.resolved
    db.commit()
    return S.comment(c)


@router.delete("/documents/{document_id}/comments/{comment_id}", status_code=204)
def delete_comment(document_id: uuid.UUID, comment_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "comment")
    c = db.get(Comment, comment_id)
    if not c or c.document_id != doc.id:
        raise NotFound("Comment not found.")
    if c.user_id != member.user_id and document_permission(db, doc, member) != "manage":
        raise AppError("You can only delete your own comments.", status_code=403, code="forbidden")
    db.delete(c)
    db.commit()


# ---------------------------------------------------------------- sharing


class ShareIn(BaseModel):
    email: CampusEmail
    permission: Literal["view", "comment", "edit"] = "view"


class VisibilityIn(BaseModel):
    visibility: Literal["workspace", "private"]


@router.get("/documents/{document_id}/shares")
def list_shares(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member)
    rows = db.scalars(select(DocumentShare).where(DocumentShare.document_id == doc.id)).all()
    return {"visibility": doc.visibility, "shares": [{"id": str(s.id), "permission": s.permission, "user": S.user(s.user)} for s in rows]}


@router.post("/documents/{document_id}/shares", status_code=201)
def share(document_id: uuid.UUID, body: ShareIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "manage")
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    target = user and db.scalar(select(Membership).where(Membership.workspace_id == doc.workspace_id, Membership.user_id == user.id))
    if not target:
        raise NotFound("Documents can be shared with members of this workspace only.")
    existing = db.scalar(select(DocumentShare).where(DocumentShare.document_id == doc.id, DocumentShare.user_id == user.id))
    if existing:
        existing.permission = body.permission
    else:
        db.add(DocumentShare(document_id=doc.id, user_id=user.id, permission=body.permission))
    activity.record(db, doc.workspace_id, member.user_id, "shared", "document", doc.id, f"shared “{doc.title}” with {user.name}")
    db.commit()
    return {"ok": True}


@router.delete("/documents/{document_id}/shares/{share_id}", status_code=204)
def unshare(document_id: uuid.UUID, share_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "manage")
    s = db.get(DocumentShare, share_id)
    if not s or s.document_id != doc.id:
        raise NotFound("Share not found.")
    db.delete(s)
    db.commit()


@router.put("/documents/{document_id}/visibility")
def set_visibility(document_id: uuid.UUID, body: VisibilityIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "manage")
    doc.visibility = body.visibility
    db.commit()
    return {"visibility": doc.visibility}


# ---------------------------------------------------------------- intelligence


@router.get("/documents/{document_id}/related")
def related(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_document(db, document_id, member)
    return related_sources(db, member, document_id=document_id)


@router.get("/documents/{document_id}/gaps")
def gaps(document_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member)
    return {"gaps": document_gaps(doc.content_md)}
