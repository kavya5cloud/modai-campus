"""Retention: applies the operator's policies from the admin console. Runs hourly in the scheduler service.

0 days means keep forever. The audit log is append-only at the database level; only this job,
inside a transaction that sets modai.retention, may delete expired audit rows, and every run
records what it removed as a new audit event.
"""

import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, text
from sqlalchemy.orm import Session

from app.core.db import SessionLocal
from app.models import AuditEvent, AuthSession, Conversation, Document, InferenceLog
from app.services import audit, platform

log = logging.getLogger("modai.retention")


def _cutoff(days: int) -> datetime | None:
    return datetime.now(timezone.utc) - timedelta(days=days) if days and days > 0 else None


def run_once(db: Session | None = None) -> dict[str, int]:
    own = db is None
    db = db or SessionLocal()
    try:
        platform.invalidate()
        cfg = platform.all_settings(db)
        removed: dict[str, int] = {}

        removed["expired_sessions"] = db.execute(delete(AuthSession).where(AuthSession.expires_at < datetime.now(timezone.utc))).rowcount

        if c := _cutoff(cfg["retention_conversations_days"]):
            removed["conversations"] = db.execute(delete(Conversation).where(Conversation.updated_at < c)).rowcount
        if c := _cutoff(cfg["retention_trash_days"]):
            # Documents in the trash past the window; their index, versions and shares cascade.
            removed["trashed_documents"] = db.execute(
                delete(Document).where(Document.deleted_at.is_not(None), Document.deleted_at < c)
            ).rowcount
        if c := _cutoff(cfg["retention_inference_logs_days"]):
            removed["inference_logs"] = db.execute(delete(InferenceLog).where(InferenceLog.created_at < c)).rowcount
        if c := _cutoff(cfg["retention_audit_days"]):
            db.execute(text("SET LOCAL modai.retention = 'on'"))
            removed["audit_events"] = db.execute(delete(AuditEvent).where(AuditEvent.created_at < c)).rowcount
            db.execute(text("SET LOCAL modai.retention = 'off'"))

        removed = {k: v for k, v in removed.items() if v}
        if removed:
            audit.record(db, "retention.run", actor_email="system", details=removed)
            log.info("retention removed %s", removed)
        db.commit()
        return removed
    finally:
        if own:
            db.close()
