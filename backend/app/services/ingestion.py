"""Knowledge ingestion: extract -> chunk -> embed -> store. Runs as a background task."""

import logging
import uuid
from datetime import datetime, timezone

from sqlalchemy import delete, select

from app.core.config import get_settings
from app.core.db import session_scope
from app.models import Chunk, Document, Source
from app.services import storage
from app.services.embeddings import get_embedder
from app.services.extract import ExtractionError, extract
from app.services.text import Section, chunk_sections, sentences, split_markdown_sections

log = logging.getLogger("modai.ingestion")


def _store_chunks(db, source: Source, sections: list[Section]) -> int:
    s = get_settings()
    chunks = chunk_sections(sections, s.chunk_size, s.chunk_overlap)
    db.execute(delete(Chunk).where(Chunk.source_id == source.id))
    if not chunks:
        return 0
    # Prefix the title so short chunks keep their context in the embedding.
    vectors = get_embedder().embed([f"{source.title}\n{c.heading or ''}\n{c.content}" for c in chunks])
    for i, (c, v) in enumerate(zip(chunks, vectors)):
        db.add(
            Chunk(
                workspace_id=source.workspace_id,
                source_id=source.id,
                ordinal=i,
                content=c.content,
                heading=c.heading,
                page=c.page,
                embedding=v,
            )
        )
    return len(chunks)


def _lead_summary(text: str, n: int = 3) -> str:
    return " ".join(sentences(text)[:n])[:600]


def process_source(source_id: str) -> None:
    """Extract and index an uploaded file."""
    with session_scope() as db:
        source = db.get(Source, uuid.UUID(source_id))
        if not source or source.kind != "file":
            return
        source.status = "processing"
        db.commit()
        try:
            extracted = extract(source.filename or "", storage.load(source.storage_key))
            count = _store_chunks(db, source, extracted.sections)
            source.page_count = extracted.page_count
            source.char_count = len(extracted.text)
            source.summary = _lead_summary(extracted.text)
            source.status = "ready"
            source.error = None
            source.indexed_at = datetime.now(timezone.utc)
            log.info("indexed source", extra={"source_id": source_id})
            if count == 0:
                source.status = "failed"
                source.error = "No text could be extracted."
        except ExtractionError as exc:
            source.status = "failed"
            source.error = str(exc)
        except Exception as exc:  # noqa: BLE001 - record any failure on the source
            log.exception("ingestion failed", extra={"source_id": source_id})
            source.status = "failed"
            source.error = f"Indexing failed: {type(exc).__name__}"


def index_document(document_id: str) -> None:
    """(Re)index an editor document so it is searchable and usable by the assistant."""
    with session_scope() as db:
        doc = db.get(Document, uuid.UUID(document_id))
        if not doc:
            return
        source = db.scalar(select(Source).where(Source.document_id == doc.id))
        if doc.deleted_at is not None or doc.is_template:
            if source:
                db.delete(source)
            return
        if source is None:
            source = Source(workspace_id=doc.workspace_id, document_id=doc.id, kind="document", title=doc.title)
            db.add(source)
            db.flush()
        source.title = doc.title or "Untitled"
        body = f"# {doc.title}\n\n{doc.content_md}" if doc.content_md.strip() else f"# {doc.title}"
        _store_chunks(db, source, split_markdown_sections(body))
        source.char_count = len(doc.content_text)
        source.summary = _lead_summary(doc.content_text)
        source.status = "ready"
        source.indexed_at = datetime.now(timezone.utc)
        doc.indexed_version = doc.version


def reindex_workspace(workspace_id: str) -> None:
    with session_scope() as db:
        ws = uuid.UUID(workspace_id)
        file_ids = db.scalars(select(Source.id).where(Source.workspace_id == ws, Source.kind == "file")).all()
        doc_ids = db.scalars(
            select(Document.id).where(Document.workspace_id == ws, Document.deleted_at.is_(None))
        ).all()
    for sid in file_ids:
        process_source(str(sid))
    for did in doc_ids:
        index_document(str(did))
