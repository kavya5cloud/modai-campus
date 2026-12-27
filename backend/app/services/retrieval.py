"""Hybrid retrieval: pgvector cosine similarity + Postgres full-text search, fused with RRF.

Every query is scoped to the given workspaces (the caller checks membership) and filtered by document-level and file-level access
control, so the assistant can never cite a private document or file the asking user can't open.
Optionally it also searches Knowledge Hub collections that were published to an audience the user
is in (computed by permissions.hub_collection_ids); only workspace-visible items of a published
collection are ever reachable that way.
"""

import uuid
from dataclasses import asdict, dataclass

from sqlalchemy import and_, false, func, or_, select
from sqlalchemy.orm import Session

from app.models import Chunk, Document, Source
from app.services.embeddings import get_embedder
from app.services.permissions import published_source_clause, readable_source_clause
from app.services import trust
from app.services.text import plain_excerpt

RRF_K = 60


@dataclass
class Hit:
    chunk_id: str
    source_id: str
    document_id: str | None
    kind: str
    title: str
    heading: str | None
    page: int | None
    content: str
    similarity: float
    score: float
    hub: bool = False
    collection_id: str | None = None
    workspace_id: str | None = None
    workspace: str | None = None  # its name, when it is not the workspace the question was asked in
    trust: str | None = None  # documents only: verified, changed, review_due or unverified

    def citation(self, n: int) -> dict:
        d = asdict(self)
        d["n"] = n
        d["snippet"] = plain_excerpt(self.content)[:320]
        del d["content"]
        return d


def _base(workspace_ids, user_id: uuid.UUID, source_ids, collection_ids, document_ids, hub_ids=None):
    branches = []
    if workspace_ids:
        branches.append(and_(Chunk.workspace_id.in_(workspace_ids), Source.workspace_id == Chunk.workspace_id, readable_source_clause(user_id)))
    if hub_ids:
        branches.append(and_(Source.collection_id.in_(hub_ids), published_source_clause()))
    q = (
        select(Chunk, Source)
        .join(Source, Source.id == Chunk.source_id)
        .outerjoin(Document, Document.id == Source.document_id)
        .where(Source.status == "ready", or_(*branches) if branches else false())
    )
    scope = []
    if source_ids:
        scope.append(Source.id.in_(source_ids))
    if collection_ids:
        scope.append(Source.collection_id.in_(collection_ids))
    if document_ids:
        scope.append(Source.document_id.in_(document_ids))
    if scope:
        q = q.where(or_(*scope))
    return q


def search(
    db: Session,
    workspace_id: uuid.UUID | list[uuid.UUID] | None,
    user_id: uuid.UUID,
    query: str,
    *,
    k: int = 8,
    source_ids: list[uuid.UUID] | None = None,
    collection_ids: list[uuid.UUID] | None = None,
    document_ids: list[uuid.UUID] | None = None,
    per_source_limit: int = 3,
    hub_collection_ids: list[uuid.UUID] | None = None,
) -> list[Hit]:
    """Search one workspace, or several (None: no workspace), plus, optionally, the given published Hub collections."""
    query = query.strip()
    if not query:
        return []
    spaces = workspace_id if isinstance(workspace_id, list) else [workspace_id] if workspace_id else []
    qvec = get_embedder().embed([query])[0]
    pool = max(k * 5, 30)

    distance = Chunk.embedding.cosine_distance(qvec)
    vec_rows = db.execute(
        _base(spaces, user_id, source_ids, collection_ids, document_ids, hub_collection_ids)
        .add_columns(distance.label("distance"))
        .order_by(distance)
        .limit(pool)
    ).all()

    tsq = func.websearch_to_tsquery("english", query)
    tsv = func.to_tsvector("english", Chunk.content)
    rank = func.ts_rank_cd(tsv, tsq)
    fts_rows = db.execute(
        _base(spaces, user_id, source_ids, collection_ids, document_ids, hub_collection_ids)
        .add_columns(rank.label("rank"))
        .where(tsv.op("@@")(tsq))
        .order_by(rank.desc())
        .limit(pool)
    ).all()

    fused: dict[uuid.UUID, dict] = {}
    for i, (chunk, source, dist) in enumerate(vec_rows):
        fused[chunk.id] = {"chunk": chunk, "source": source, "sim": 1 - float(dist), "score": 1 / (RRF_K + i + 1)}
    for i, (chunk, source, _rank) in enumerate(fts_rows):
        entry = fused.setdefault(chunk.id, {"chunk": chunk, "source": source, "sim": None, "score": 0.0})
        entry["score"] += 1 / (RRF_K + i + 1)

    # Trusted knowledge: verified pages rank slightly higher, pages overdue for review slightly lower.
    doc_ids = {e["source"].document_id for e in fused.values() if e["source"].document_id}
    trust_of = {d.id: trust.status(d) for d in db.scalars(select(Document).where(Document.id.in_(doc_ids))).all()} if doc_ids else {}
    for e in fused.values():
        e["trust"] = trust_of.get(e["source"].document_id)
        e["score"] *= trust.RANK_WEIGHT.get(e["trust"], 1.0)

    ranked = sorted(fused.values(), key=lambda e: e["score"], reverse=True)
    hits: list[Hit] = []
    per_source: dict[uuid.UUID, int] = {}
    for e in ranked:
        chunk, source = e["chunk"], e["source"]
        if per_source.get(source.id, 0) >= per_source_limit:
            continue
        per_source[source.id] = per_source.get(source.id, 0) + 1
        sim = e["sim"]
        if sim is None:
            sim = 1 - float(db.scalar(select(Chunk.embedding.cosine_distance(qvec)).where(Chunk.id == chunk.id)))
        hits.append(
            Hit(
                chunk_id=str(chunk.id),
                source_id=str(source.id),
                document_id=str(source.document_id) if source.document_id else None,
                kind=source.kind,
                title=source.title,
                heading=chunk.heading,
                page=chunk.page,
                content=chunk.content,
                similarity=round(sim, 4),
                score=round(e["score"], 5),
                hub=source.workspace_id not in spaces,
                workspace_id=str(source.workspace_id),
                collection_id=str(source.collection_id) if source.collection_id else None,
                trust=e["trust"],
            )
        )
        if len(hits) >= k:
            break
    return hits
