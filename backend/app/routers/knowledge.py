import hashlib
import uuid

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import AppError, Forbidden, NotFound
from app.deps import workspace_member
from app.models import CAMPUS_ROLES, Chunk, Collection, Membership, OrgUnit, Source
from app.services import activity, audit, filecheck, retrieval, storage, tasks
from app.services.extract import SUPPORTED_EXTENSIONS
from app.services.insights import related_sources
from app.services.permissions import readable_file_clause, require_role, role_at_least
from app.services.text import plain_excerpt

router = APIRouter(prefix="/api/workspaces/{workspace_id}/knowledge", tags=["knowledge"])


class CollectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)


class SourcePatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    collection_id: uuid.UUID | None = None
    clear_collection: bool = False
    visibility: Literal["workspace", "private"] | None = None


class Audience(BaseModel):
    roles: list[str] = []
    org_units: list[uuid.UUID] = []


PUBLISHER_ROLES = ("faculty", "staff")


def _collection(db: Session, member: Membership, cid: uuid.UUID) -> Collection:
    c = db.get(Collection, cid)
    if not c or c.workspace_id != member.workspace_id:
        raise NotFound("Collection not found.")
    return c


def _source(db: Session, member: Membership, sid: uuid.UUID) -> Source:
    s = db.get(Source, sid)
    if not s or s.workspace_id != member.workspace_id or s.kind != "file":
        raise NotFound("File not found.")
    if s.visibility == "private" and s.created_by != member.user_id:
        raise NotFound("File not found.")  # private files don't exist for anyone else, admins included
    return s


@router.get("/collections")
def list_collections(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    counts = dict(db.execute(
        select(Source.collection_id, func.count())
        .where(Source.workspace_id == member.workspace_id, Source.kind == "file", readable_file_clause(member.user_id))
        .group_by(Source.collection_id)
    ).all())
    rows = db.scalars(select(Collection).where(Collection.workspace_id == member.workspace_id).order_by(Collection.name)).all()
    return [S.collection(c, counts.get(c.id, 0)) for c in rows]


@router.post("/collections", status_code=201)
def create_collection(body: CollectionIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    c = Collection(workspace_id=member.workspace_id, created_by=member.user_id, **body.model_dump())
    db.add(c)
    db.commit()
    return S.collection(c, 0)


@router.patch("/collections/{collection_id}")
def update_collection(collection_id: uuid.UUID, body: CollectionIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    c = _collection(db, member, collection_id)
    c.name, c.description = body.name, body.description
    db.commit()
    return S.collection(c)


@router.delete("/collections/{collection_id}", status_code=204)
def delete_collection(collection_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Removes the collection; its files stay in the workspace, uncategorised."""
    require_role(member, "editor")
    c = _collection(db, member, collection_id)
    if c.published:
        require_role(member, "admin")
    audit.record(db, "collection.delete", actor=member.user, target_type="collection", target_id=c.id,
                 workspace_id=member.workspace_id, request=request, details={"name": c.name, "was_published": bool(c.published)})
    db.delete(c)
    db.commit()


# ---------------------------------------------------------------- publishing to the campus Knowledge Hub


def _may_publish(member: Membership) -> None:
    u = member.user
    if member.workspace.kind == "personal":
        raise AppError("Collections in a personal workspace can't be published. Move them to a course, department or team workspace.")
    require_role(member, "admin")
    if u.admin_role != "it_admin" and u.campus_role not in PUBLISHER_ROLES:
        raise Forbidden("Only faculty and staff can publish to the Knowledge Hub.")


@router.put("/collections/{collection_id}/publish")
def publish_collection(collection_id: uuid.UUID, body: Audience, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Publish (or re-target) a collection. An empty audience means everyone on campus.

    Only workspace-visible files and documents in the collection become readable through the Hub;
    private items stay private.
    """
    _may_publish(member)
    c = _collection(db, member, collection_id)
    bad = [r for r in body.roles if r not in CAMPUS_ROLES]
    if bad:
        raise AppError(f"Unknown campus role(s): {', '.join(bad)}.")
    units = list(dict.fromkeys(body.org_units))
    if units and len(db.scalars(select(OrgUnit.id).where(OrgUnit.id.in_(units))).all()) != len(units):
        raise AppError("One or more departments don't exist.")
    first = not c.published
    c.published, c.published_by = True, member.user_id
    c.audience = {"roles": list(dict.fromkeys(body.roles)), "org_units": [str(u) for u in units]}
    if first:
        c.published_at = datetime.now(timezone.utc)
    audit.record(db, "hub.publish" if first else "hub.retarget", actor=member.user, target_type="collection", target_id=c.id,
                 workspace_id=member.workspace_id, request=request, details={"name": c.name, "audience": c.audience})
    activity.record(db, member.workspace_id, member.user_id, "published", "collection", c.id, f"published “{c.name}” to the Knowledge Hub")
    db.commit()
    return S.collection(c)


@router.delete("/collections/{collection_id}/publish")
def unpublish_collection(collection_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    c = _collection(db, member, collection_id)
    if c.published:
        c.published, c.published_at = False, None
        audit.record(db, "hub.unpublish", actor=member.user, target_type="collection", target_id=c.id,
                     workspace_id=member.workspace_id, request=request, details={"name": c.name})
        db.commit()
    return S.collection(c)


@router.get("/sources")
def list_sources(
    collection_id: uuid.UUID | None = None, q: str | None = None, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)
):
    query = select(Source).where(Source.workspace_id == member.workspace_id, Source.kind == "file", readable_file_clause(member.user_id))
    if collection_id:
        query = query.where(Source.collection_id == collection_id)
    if q:
        query = query.where(Source.title.ilike(f"%{q}%"))
    return [S.source(s) for s in db.scalars(query.order_by(Source.created_at.desc())).all()]


@router.post("/sources", status_code=201)
async def upload(
    files: list[UploadFile] = File(...),
    collection_id: uuid.UUID | None = Form(None),
    visibility: Literal["workspace", "private"] | None = Form(None),
    member: Membership = Depends(workspace_member),
    db: Session = Depends(get_db),
):
    require_role(member, "editor")
    # Research workspaces keep files private to the uploader unless they choose otherwise.
    visibility = visibility or ("private" if member.workspace.kind == "research" else "workspace")
    if collection_id:
        _collection(db, member, collection_id)
    limit = get_settings().max_upload_mb * 1024 * 1024
    created = []
    for f in files:
        name = (f.filename or "upload").replace("\\", "/").rsplit("/", 1)[-1][:500]
        ext = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if ext not in SUPPORTED_EXTENSIONS:
            raise AppError(f"{name}: unsupported file type. Supported: {', '.join(sorted(SUPPORTED_EXTENSIONS))}", code="unsupported_type", status_code=415)
        data = await f.read(limit + 1)
        if len(data) > limit:
            raise AppError(f"{name} is larger than {get_settings().max_upload_mb} MB.", code="too_large", status_code=413)
        if not data:
            raise AppError(f"{name} is empty.")
        filecheck.validate(name, ext, data)
        s = Source(
            workspace_id=member.workspace_id, collection_id=collection_id, kind="file", title=name.rsplit(".", 1)[0] or name,
            filename=name, mime_type=SUPPORTED_EXTENSIONS[ext], size_bytes=len(data), storage_key=storage.save(member.workspace_id, data),
            sha256=hashlib.sha256(data).hexdigest(), status="pending", created_by=member.user_id, visibility=visibility,
        )
        db.add(s)
        db.flush()
        activity.record(db, member.workspace_id, member.user_id, "uploaded", "source", s.id, f"uploaded {name}")
        created.append(s)
    db.commit()
    for s in created:
        tasks.enqueue("app.services.ingestion.process_source", str(s.id))
    for s in created:
        db.refresh(s)
    return [S.source(s) for s in created]


@router.get("/sources/{source_id}")
def get_source(source_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    s = _source(db, member, source_id)
    chunks = db.scalars(select(Chunk).where(Chunk.source_id == s.id).order_by(Chunk.ordinal).limit(200)).all()
    return {
        **S.source(s),
        "chunks": [{"ordinal": c.ordinal, "heading": c.heading, "page": c.page, "content": c.content} for c in chunks],
        "related": related_sources(db, member, source_id=s.id),
    }


@router.patch("/sources/{source_id}")
def update_source(source_id: uuid.UUID, body: SourcePatch, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    s = _source(db, member, source_id)
    if body.visibility and body.visibility != s.visibility:
        if s.created_by != member.user_id and not role_at_least(member.role, "admin"):
            raise Forbidden("Only the uploader or a workspace admin can change who sees this file.")
        audit.record(db, "file.visibility", actor=member.user, target_type="source", target_id=s.id, workspace_id=member.workspace_id,
                     request=request, details={"from": s.visibility, "to": body.visibility})
        s.visibility = body.visibility
    if body.title:
        s.title = body.title
    if body.clear_collection:
        s.collection_id = None
    elif body.collection_id:
        s.collection_id = _collection(db, member, body.collection_id).id
    db.commit()
    return S.source(s)


@router.get("/sources/{source_id}/download")
def download(source_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    s = _source(db, member, source_id)
    safe = (s.filename or "file").replace('"', "")
    return Response(
        storage.load(s.storage_key), media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{safe}"', "X-Content-Type-Options": "nosniff"},
    )


@router.post("/sources/{source_id}/reprocess", status_code=202)
def reprocess(source_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    s = _source(db, member, source_id)
    s.status, s.error = "pending", None
    db.commit()
    tasks.enqueue("app.services.ingestion.process_source", str(s.id))
    return {"status": "pending"}


@router.delete("/sources/{source_id}", status_code=204)
def delete_source(source_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    s = _source(db, member, source_id)
    key = s.storage_key
    audit.record(db, "file.delete", actor=member.user, target_type="source", target_id=s.id, workspace_id=member.workspace_id,
                 request=request, details={"filename": s.filename, "sha256": s.sha256})
    db.delete(s)
    db.commit()
    if key:
        storage.delete(key)


@router.post("/reindex", status_code=202)
def reindex(member: Membership = Depends(workspace_member)):
    require_role(member, "admin")
    tasks.enqueue("app.services.ingestion.reindex_workspace", str(member.workspace_id))
    return {"status": "queued"}


@router.get("/search")
def semantic_search(
    q: str = Query(min_length=1, max_length=1000),
    k: int = Query(10, le=50),
    collection_id: list[uuid.UUID] | None = Query(None),
    member: Membership = Depends(workspace_member),
    db: Session = Depends(get_db),
):
    hits = retrieval.search(db, member.workspace_id, member.user_id, q, k=k, collection_ids=collection_id)
    return [{**h.citation(i), "content": plain_excerpt(h.content)} for i, h in enumerate(hits, 1)]

