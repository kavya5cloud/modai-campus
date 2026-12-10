"""Keeps the vector index in step with the configured embedding model.

Vectors from different embedding models are not comparable, so when the operator changes the model
(or its dimension) every chunk must be re-embedded. On startup we compare the configured signature
with the one the index was built with; on a change we resize the column if needed and queue a full
re-index. Retrieval keeps working (lexical search) while the worker rebuilds.
"""

import logging

from sqlalchemy import select, text

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.models import PlatformSetting, Workspace

log = logging.getLogger("modai.index")
KEY = "_embedding_signature"
LOCK_ID = 7_342_001


def signature() -> str:
    s = get_settings()
    model = s.embedding_model if s.embedding_provider != "hash" else "hash"
    return f"{s.embedding_provider}:{model}:{s.embedding_dim}"


def column_dim(db) -> int | None:
    return db.scalar(text(
        "SELECT atttypmod FROM pg_attribute WHERE attrelid = 'chunks'::regclass AND attname = 'embedding'"
    ))


def ensure_index() -> str:
    """Returns what it did: 'unchanged', 'recorded', or 'reindex'."""
    from app.services import tasks

    want, dim = signature(), get_settings().embedding_dim
    with SessionLocal() as db:
        if not db.scalar(text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": LOCK_ID}):
            return "unchanged"  # another process is handling it
        row = db.get(PlatformSetting, KEY)
        have = row.value if row else None
        if have == want:
            return "unchanged"
        has_chunks = bool(db.scalar(text("SELECT EXISTS (SELECT 1 FROM chunks)")))
        if column_dim(db) != dim:
            log.warning("embedding dimension changed to %s: rebuilding the vector column", dim)
            db.execute(text("DROP INDEX IF EXISTS ix_chunks_embedding_hnsw"))
            db.execute(text("DELETE FROM chunks"))
            db.execute(text(f"ALTER TABLE chunks ALTER COLUMN embedding TYPE vector({int(dim)})"))
            db.execute(text(
                "CREATE INDEX ix_chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)"
            ))
        if row:
            row.value = want
        else:
            db.add(PlatformSetting(key=KEY, value=want))
        ws_ids = db.scalars(select(Workspace.id)).all() if has_chunks or have else []
        db.commit()
    if not ws_ids:
        return "recorded"
    log.warning("embedding model changed (%s -> %s): re-indexing %d workspaces", have, want, len(ws_ids))
    for ws in ws_ids:
        tasks.enqueue("app.services.ingestion.reindex_workspace", str(ws))
    return "reindex"
