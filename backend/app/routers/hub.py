"""Campus Knowledge Hub: collections that faculty and staff published from their workspaces.

A collection is visible to a user when its audience matches them (campus role and/or department,
including parent units). Only workspace-visible files and documents inside it are reachable here;
private items, conversations and everything else in the owning workspace stay out of reach.
Every lookup outside the user's audience answers 404, so the Hub never reveals what exists.
"""

import uuid

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.db import get_db
from app.core.errors import NotFound
from app.deps import current_user
from app.models import Chunk, Collection, Document, Source, User, Workspace
from app.services import audit, retrieval, storage
from app.services.permissions import hub_collection_ids, published_source_clause
from app.services.text import plain_excerpt

router = APIRouter(prefix="/api/hub", tags=["hub"])


def _visible_sources(ids: list[uuid.UUID]):
    return (
        select(Source)
        .outerjoin(Document, Document.id == Source.document_id)
        .where(Source.collection_id.in_(ids), Source.status == "ready", published_source_clause())
    )


def _hub_collection(db: Session, user: User, cid: uuid.UUID) -> Collection:
    if cid not in hub_collection_ids(db, user):
        raise NotFound("Collection not found.")
    return db.get(Collection, cid)


def _hub_source(db: Session, user: User, sid: uuid.UUID) -> Source:
    ids = hub_collection_ids(db, user)
    s = db.scalar(_visible_sources(ids).where(Source.id == sid)) if ids else None
    if not s:
        raise NotFound("Not found.")
    return s


def _card(c: Collection, ws: Workspace, count: int) -> dict:
    return {**S.collection(c, count), "workspace": {"id": str(ws.id), "name": ws.name, "kind": ws.kind}}


@router.get("/collections")
def list_collections(q: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ids = hub_collection_ids(db, user)
    if not ids:
        return []
    sub = _visible_sources(ids).subquery()
    counts = dict(db.execute(select(sub.c.collection_id, func.count()).group_by(sub.c.collection_id)).all())
    query = select(Collection, Workspace).join(Workspace, Workspace.id == Collection.workspace_id).where(Collection.id.in_(ids))
    if q:
        query = query.where(Collection.name.ilike(f"%{q.strip()}%") | Collection.description.ilike(f"%{q.strip()}%"))
    rows = db.execute(query.order_by(Collection.published_at.desc().nulls_last(), Collection.name)).all()
    return [_card(c, ws, counts.get(c.id, 0)) for c, ws in rows]


@router.get("/collections/{collection_id}")
def get_collection(collection_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _hub_collection(db, user, collection_id)
    sources = db.scalars(_visible_sources([c.id]).order_by(Source.title)).all()
    return {**_card(c, db.get(Workspace, c.workspace_id), len(sources)), "sources": [S.source(s) for s in sources]}


@router.get("/sources/{source_id}")
def get_source(source_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = _hub_source(db, user, source_id)
    chunks = db.scalars(select(Chunk).where(Chunk.source_id == s.id).order_by(Chunk.ordinal).limit(200)).all()
    c = db.get(Collection, s.collection_id)
    return {
        **S.source(s),
        "collection": {"id": str(c.id), "name": c.name},
        "chunks": [{"ordinal": ch.ordinal, "heading": ch.heading, "page": ch.page, "content": ch.content} for ch in chunks],
    }


@router.get("/sources/{source_id}/download")
def download(source_id: uuid.UUID, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = _hub_source(db, user, source_id)
    if s.kind != "file" or not s.storage_key:
        raise NotFound("Not found.")
    audit.record_now("hub.download", actor=user, target_type="source", target_id=s.id, workspace_id=s.workspace_id, request=request)
    safe = (s.filename or "file").replace('"', "")
    return Response(
        storage.load(s.storage_key), media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{safe}"', "X-Content-Type-Options": "nosniff"},
    )


@router.get("/search")
def search(
    q: str = Query(min_length=1, max_length=1000), k: int = Query(10, le=50),
    collection_id: list[uuid.UUID] | None = Query(None),
    user: User = Depends(current_user), db: Session = Depends(get_db),
):
    ids = hub_collection_ids(db, user)
    if collection_id:
        ids = [i for i in ids if i in set(collection_id)]
    if not ids:
        return []
    hits = retrieval.search(db, None, user.id, q, k=k, hub_collection_ids=ids)
    return [{**h.citation(i), "content": plain_excerpt(h.content)} for i, h in enumerate(hits, 1)]


@router.get("/org-units")
def org_units(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The campus directory of departments, for choosing a publishing audience. Names only."""
    from app.models import OrgUnit

    return [
        {"id": str(u.id), "name": u.name, "code": u.code, "parent_id": str(u.parent_id) if u.parent_id else None}
        for u in db.scalars(select(OrgUnit).order_by(OrgUnit.name)).all()
    ]
