"""Document lifecycle: create, autosave with optimistic concurrency, version snapshots, templates."""

import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict
from app.models import Document, DocumentVersion, Membership
from app.services import activity, tasks
from app.services.text import markdown_to_text, prosemirror_to_markdown

SNAPSHOT_INTERVAL = timedelta(minutes=10)

BUILTIN_TEMPLATES = [
    {
        "key": "meeting-notes",
        "title": "Meeting notes",
        "icon": "🗓",
        "description": "Agenda, notes, decisions and action items.",
        "content_md": "## Attendees\n\n- Name\n\n## Agenda\n\n1. Topic\n\n## Notes\n\n\n\n## Decisions\n\n- Decision\n\n## Action items\n\n- [ ] Owner: task",
    },
    {
        "key": "product-spec",
        "title": "Product spec",
        "icon": "📐",
        "description": "Problem, goals, requirements, open questions.",
        "content_md": "## Problem\n\n\n\n## Goals\n\n- Goal\n\n## Non-goals\n\n- Out of scope\n\n## Requirements\n\n| Requirement | Priority | Notes |\n| --- | --- | --- |\n|  | P0 |  |\n\n## Open questions\n\n- Question",
    },
    {
        "key": "research-brief",
        "title": "Research brief",
        "icon": "🔎",
        "description": "Question, method, findings, implications.",
        "content_md": "## Research question\n\n\n\n## Method\n\n\n\n## Key findings\n\n1. Finding\n\n## Implications\n\n\n\n## Sources\n\n- Source",
    },
    {
        "key": "weekly-update",
        "title": "Weekly update",
        "icon": "📈",
        "description": "Progress, metrics, risks, next week.",
        "content_md": "## Highlights\n\n- Highlight\n\n## Progress\n\n\n\n## Metrics\n\n| Metric | This week | Last week |\n| --- | --- | --- |\n|  |  |  |\n\n## Risks & blockers\n\n- Risk\n\n## Next week\n\n- Plan",
    },
    {
        "key": "decision-record",
        "title": "Decision record",
        "icon": "⚖️",
        "description": "Context, options considered, decision, consequences.",
        "content_md": "## Context\n\n\n\n## Options considered\n\n1. Option\n\n## Decision\n\n\n\n## Consequences\n\n- Consequence",
    },
]


def _derive(doc: Document) -> None:
    if doc.content_json:
        doc.content_md = prosemirror_to_markdown(doc.content_json)
    doc.content_text = markdown_to_text(doc.content_md)


def _snapshot(db: Session, doc: Document, user_id: uuid.UUID | None, label: str | None = None) -> None:
    db.add(
        DocumentVersion(
            document_id=doc.id, version=doc.version, title=doc.title, content_json=doc.content_json,
            content_md=doc.content_md, label=label, created_by=user_id,
        )
    )


def create_document(
    db: Session,
    member: Membership,
    *,
    title: str = "Untitled",
    content_md: str = "",
    content_json: dict | None = None,
    project_id: uuid.UUID | None = None,
    folder_id: uuid.UUID | None = None,
    visibility: str = "workspace",
    is_template: bool = False,
    icon: str | None = None,
) -> Document:
    doc = Document(
        workspace_id=member.workspace_id, title=title or "Untitled", content_md=content_md, content_json=content_json,
        project_id=project_id, folder_id=folder_id, visibility=visibility, is_template=is_template, icon=icon,
        created_by=member.user_id, updated_by=member.user_id, owner_id=member.user_id,
    )
    _derive(doc)
    db.add(doc)
    db.flush()
    _snapshot(db, doc, member.user_id, "Created")
    activity.record(db, member.workspace_id, member.user_id, "created", "document", doc.id, f"created “{doc.title}”")
    db.commit()
    tasks.enqueue("app.services.ingestion.index_document", str(doc.id))
    return doc


def update_document(
    db: Session,
    doc: Document,
    member: Membership,
    *,
    base_version: int | None,
    title: str | None = None,
    content_json: dict | None = None,
    content_md: str | None = None,
    icon: str | None = None,
) -> Document:
    """Autosave. Rejects stale writes (base_version != current) so concurrent editors never silently overwrite."""
    if base_version is not None and base_version != doc.version:
        raise Conflict("This document was changed by someone else. Reload to see the latest version.")
    changed = False
    if title is not None and title != doc.title:
        doc.title, changed = title or "Untitled", True
    if icon is not None and icon != doc.icon:
        doc.icon, changed = icon or None, True
    if content_json is not None and content_json != doc.content_json:
        doc.content_json, changed = content_json, True
    elif content_md is not None and content_json is None and content_md != doc.content_md:
        doc.content_md, doc.content_json, changed = content_md, None, True
    if not changed:
        return doc
    _derive(doc)
    doc.version += 1
    doc.updated_by = member.user_id
    doc.updated_at = datetime.now(timezone.utc)
    last = db.scalar(
        select(DocumentVersion).where(DocumentVersion.document_id == doc.id).order_by(DocumentVersion.version.desc()).limit(1)
    )
    if last is None or last.created_by != member.user_id or doc.updated_at - last.created_at > SNAPSHOT_INTERVAL:
        _snapshot(db, doc, member.user_id)
        activity.record(db, doc.workspace_id, member.user_id, "edited", "document", doc.id, f"edited “{doc.title}”")
    db.commit()
    tasks.enqueue("app.services.ingestion.index_document", str(doc.id))
    return doc


def save_named_version(db: Session, doc: Document, member: Membership, label: str) -> DocumentVersion:
    existing = db.scalar(select(DocumentVersion).where(DocumentVersion.document_id == doc.id, DocumentVersion.version == doc.version))
    if existing:
        existing.label = label
        db.commit()
        return existing
    _snapshot(db, doc, member.user_id, label)
    db.commit()
    return db.scalar(select(DocumentVersion).where(DocumentVersion.document_id == doc.id, DocumentVersion.version == doc.version))


def restore_version(db: Session, doc: Document, member: Membership, version: DocumentVersion) -> Document:
    doc.title = version.title
    doc.content_json = version.content_json
    doc.content_md = version.content_md
    _derive(doc)
    doc.version += 1
    doc.updated_by = member.user_id
    doc.updated_at = datetime.now(timezone.utc)
    _snapshot(db, doc, member.user_id, f"Restored from v{version.version}")
    activity.record(db, doc.workspace_id, member.user_id, "restored", "document", doc.id, f"restored “{doc.title}” to v{version.version}")
    db.commit()
    tasks.enqueue("app.services.ingestion.index_document", str(doc.id))
    return doc
