"""Intelligence layer: related knowledge, gaps, patterns, recommendations and (data-permitting) forecasts.

Everything here is computed from the workspace itself and only over content the user can see.
Predictions are only offered when there is enough history; otherwise the response says why not.
"""

import re
import uuid
from collections import Counter
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import Chunk, Conversation, Document, Invoice, Membership, Message, Project, Source
from app.services import trust
from app.services.permissions import readable_file_clause, readable_source_clause, visible_documents_clause
from app.services.text import STOPWORDS, tokenize

GAP_SIMILARITY = 0.22  # assistant answers whose best source scored below this are treated as gaps


def _now() -> datetime:
    return datetime.now(timezone.utc)


def related_sources(db: Session, member: Membership, *, document_id: uuid.UUID | None = None, source_id: uuid.UUID | None = None, k: int = 6) -> list[dict]:
    """Sources semantically closest to a document or file (centroid of its chunk embeddings)."""
    src = db.scalar(select(Source).where(Source.document_id == document_id) if document_id else select(Source).where(Source.id == source_id))
    if not src or src.workspace_id != member.workspace_id:
        return []
    centroid = db.scalar(select(func.avg(Chunk.embedding, type_=Chunk.embedding.type)).where(Chunk.source_id == src.id))
    if centroid is None:
        return []
    dist = Chunk.embedding.cosine_distance(centroid)
    rows = db.execute(
        select(Source, func.min(dist).label("d"))
        .join(Chunk, Chunk.source_id == Source.id)
        .outerjoin(Document, Document.id == Source.document_id)
        .where(
            Source.workspace_id == member.workspace_id, Source.id != src.id, Source.status == "ready",
            readable_source_clause(member.user_id),
        )
        .group_by(Source.id)
        .order_by("d")
        .limit(k)
    ).all()
    return [
        {"source_id": str(s.id), "document_id": str(s.document_id) if s.document_id else None, "kind": s.kind, "title": s.title, "similarity": round(1 - float(d), 3)}
        for s, d in rows
        if 1 - float(d) > 0.1
    ]


def document_gaps(md: str) -> list[str]:
    """Structural gaps in a document: empty sections, placeholders, unresolved TODOs, open questions."""
    gaps = []
    sections = re.split(r"(?m)^(#{1,6} .+)$", md)
    for i in range(1, len(sections), 2):
        heading = sections[i].lstrip("# ").strip()
        body = sections[i + 1] if i + 1 < len(sections) else ""
        if not re.sub(r"[\s\-\*\|\[\]0-9.:]+", "", body):
            gaps.append(f"Section “{heading}” is empty.")
    for m in re.finditer(r"(?im)\b(TODO|TBD|FIXME|XXX)\b[:\s]*(.{0,80})", md):
        gaps.append(f"Unresolved {m.group(1).upper()}: {m.group(2).strip() or '(no detail)'}")
    unchecked = len(re.findall(r"(?m)^\s*- \[ \]\s*\S", md))
    if unchecked:
        gaps.append(f"{unchecked} open action item{'s' if unchecked != 1 else ''}.")
    if md.strip() and len(md.split()) < 40:
        gaps.append("The document is very short; consider adding context, goals or decisions.")
    return gaps


def _weekly_series(db: Session, workspace_id: uuid.UUID, weeks: int = 8) -> list[dict]:
    start = (_now() - timedelta(weeks=weeks)).replace(hour=0, minute=0, second=0, microsecond=0)
    rows = db.execute(
        select(func.date_trunc("week", Document.created_at).label("w"), func.count())
        .where(Document.workspace_id == workspace_id, Document.created_at >= start, Document.is_template.is_(False))
        .group_by("w")
    ).all()
    counts = {r[0].date(): r[1] for r in rows}
    monday = (_now() - timedelta(days=_now().weekday())).date()
    series = []
    for i in range(weeks - 1, -1, -1):
        wk = monday - timedelta(weeks=i)
        series.append({"week": wk.isoformat(), "documents": counts.get(wk, 0)})
    return series


def _forecast(series: list[dict]) -> dict:
    ys = [p["documents"] for p in series]
    active = sum(1 for y in ys if y > 0)
    if active < 4 or sum(ys) < 8:
        return {"available": False, "reason": "Not enough history yet. Forecasts need at least 4 active weeks and 8 documents."}
    n = len(ys)
    xs = list(range(n))
    mx, my = sum(xs) / n, sum(ys) / n
    var = sum((x - mx) ** 2 for x in xs) or 1
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / var
    nxt = max(0.0, my + slope * (n - mx))
    trend = "growing" if slope > 0.25 else "declining" if slope < -0.25 else "steady"
    return {"available": True, "next_week_documents": round(nxt, 1), "trend": trend, "method": "linear trend over the last 8 weeks"}


def workspace_insights(db: Session, member: Membership) -> dict:
    ws, uid = member.workspace_id, member.user_id
    visible = select(Document).where(Document.workspace_id == ws, Document.is_template.is_(False), visible_documents_clause(uid))

    total_docs = db.scalar(select(func.count()).select_from(visible.subquery())) or 0
    sources = db.execute(select(Source.status, func.count()).where(Source.workspace_id == ws, Source.kind == "file", readable_file_clause(uid)).group_by(Source.status)).all()
    source_counts = {s: c for s, c in sources}

    stale = db.scalars(visible.where(Document.updated_at < _now() - timedelta(days=60)).order_by(Document.updated_at).limit(5)).all()
    unfiled = db.scalars(visible.where(Document.project_id.is_(None)).order_by(Document.updated_at.desc()).limit(5)).all()
    thin = db.scalars(
        visible.where(func.length(Document.content_text) < 80, Document.created_at < _now() - timedelta(days=1)).limit(5)
    ).all()
    failed = db.scalars(select(Source).outerjoin(Document, Document.id == Source.document_id).where(Source.workspace_id == ws, Source.status == "failed", readable_source_clause(uid)).limit(5)).all()

    # Knowledge gaps: the user's questions the workspace could not answer well.
    gap_rows = db.execute(
        select(Message, Conversation)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(
            Conversation.workspace_id == ws, Conversation.user_id == uid, Message.role == "assistant",
            Message.created_at >= _now() - timedelta(days=30),
            or_(Message.retrieval_score.is_(None), Message.retrieval_score < GAP_SIMILARITY),
        )
        .order_by(Message.created_at.desc())
        .limit(20)
    ).all()
    gaps = []
    for msg, conv in gap_rows:
        q = db.scalar(
            select(Message.content).where(Message.conversation_id == conv.id, Message.role == "user", Message.created_at <= msg.created_at)
            .order_by(Message.created_at.desc()).limit(1)
        )
        if q and q not in gaps:
            gaps.append(q[:200])
    gaps = gaps[:6]

    # Patterns: recurring themes across recently edited documents (document frequency).
    recent = db.scalars(visible.where(Document.updated_at >= _now() - timedelta(days=30)).limit(200)).all()
    df: Counter = Counter()
    for d in recent:
        df.update({w for w in tokenize(f"{d.title} {d.content_text}") if w not in STOPWORDS and len(w) > 3})
    themes = [{"term": t, "documents": c} for t, c in df.most_common(40) if c >= 2][:10]

    series = _weekly_series(db, ws)
    projects = db.scalar(select(func.count()).where(Project.workspace_id == ws, Project.archived.is_(False))) or 0

    recs = []
    late = db.scalars(select(Invoice).where(Invoice.workspace_id == ws, Invoice.status == "sent", Invoice.due_date < _now().date()).order_by(Invoice.due_date)).all()
    if late:
        one = f"{late[0].number} to {late[0].customer_name} is overdue."
        recs.append({"kind": "money", "text": one if len(late) == 1 else f"{len(late)} invoices are overdue, the oldest to {late[0].customer_name}.",
                     "action": f"/invoices/{late[0].id}" if len(late) == 1 else "/invoices"})
    due = [d for d in db.scalars(visible.where(Document.verified_at.is_not(None), Document.review_interval_days.is_not(None)).limit(500)).all() if trust.status(d) == "review_due"]
    if due:
        recs.append({"kind": "review", "text": f"“{due[0].title}” is due for review" + (f", with {len(due) - 1} more." if len(due) > 1 else "."), "action": "/review"})
    if total_docs == 0:
        recs.append({"kind": "start", "text": "Create your first document or start from a template.", "action": "/documents"})
    if source_counts.get("ready", 0) == 0:
        recs.append({"kind": "knowledge", "text": "Upload PDFs, Word files or notes to the Knowledge hub so the assistant can answer from them.", "action": "/knowledge"})
    if unfiled and projects:
        recs.append({"kind": "organize", "text": f"{len(unfiled)}+ documents aren't in a project. Filing them improves scoped search.", "action": "/documents"})
    if stale:
        recs.append({"kind": "review", "text": f"“{stale[0].title}” hasn't been updated in over 60 days. Review whether it's still accurate.", "action": f"/documents/{stale[0].id}"})
    if gaps:
        recs.append({"kind": "gap", "text": f"The assistant couldn't find good sources for “{gaps[0][:80]}”. Consider documenting it.", "action": "/documents"})
    if failed:
        recs.append({"kind": "fix", "text": f"{len(failed)} file(s) failed to index. Check the Knowledge hub.", "action": "/knowledge"})

    def brief(d: Document) -> dict:
        return {"id": str(d.id), "title": d.title, "updated_at": d.updated_at.isoformat()}

    return {
        "stats": {
            "documents": total_docs, "projects": projects,
            "files_ready": source_counts.get("ready", 0), "files_processing": source_counts.get("pending", 0) + source_counts.get("processing", 0),
            "files_failed": source_counts.get("failed", 0),
        },
        "stale_documents": [brief(d) for d in stale],
        "unfiled_documents": [brief(d) for d in unfiled],
        "thin_documents": [brief(d) for d in thin],
        "failed_sources": [{"id": str(s.id), "title": s.title, "error": s.error} for s in failed],
        "knowledge_gaps": gaps,
        "themes": themes,
        "activity_series": series,
        "forecast": _forecast(series),
        "recommendations": recs,
    }
