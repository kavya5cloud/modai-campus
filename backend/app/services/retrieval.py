"""Hybrid retrieval: pgvector cosine similarity + Postgres full-text search, fused with RRF.

Every query is scoped to one workspace and filtered by document-level access control, so the
assistant can never cite a private document the asking user can't open.
"""

import uuid
from dataclasses import asdict, dataclass

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import Chunk, Document, Source
from app.services.embeddings import get_embedder
from app.services.permissions import visible_documents_clause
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

    def citation(self, n: int) -> dict:
        d = asdict(self)
        d["n"] = n
        d["snippet"] = plain_excerpt(self.content)[:320]
        del d["content"]
        return d


def _base(workspace_id: uuid.UUID, user_id: uuid.UUID, source_ids, collection_ids, document_ids):
    q = (
        select(Chunk, Source)
        .join(Source, Source.id == Chunk.source_id)
        .outerjoin(Document, Document.id == Source.document_id)
        .where(
            Chunk.workspace_id == workspace_id,
            Source.workspace_id == workspace_id,
            Source.status == "ready",
            or_(Source.document_id.is_(None), visible_documents_clause(user_id)),
        )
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
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    query: str,
    *,
    k: int = 8,
    source_ids: list[uuid.UUID] | None = None,
    collection_ids: list[uuid.UUID] | None = None,
    document_ids: list[uuid.UUID] | None = None,
    per_source_limit: int = 3,
) -> list[Hit]:
    query = query.strip()
    if not query:
        return []
    qvec = get_embedder().embed([query])[0]
    pool = max(k * 5, 30)

    distance = Chunk.embedding.cosine_distance(qvec)
    vec_rows = db.execute(
        _base(workspace_id, user_id, source_ids, collection_ids, document_ids)
        .add_columns(distance.label("distance"))
        .order_by(distance)
        .limit(pool)
    ).all()

    tsq = func.websearch_to_tsquery("english", query)
    tsv = func.to_tsvector("english", Chunk.content)
    rank = func.ts_rank_cd(tsv, tsq)
    fts_rows = db.execute(
        _base(workspace_id, user_id, source_ids, collection_ids, document_ids)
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
            )
        )
        if len(hits) >= k:
            break
    return hits
