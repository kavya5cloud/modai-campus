"""Security audit log. Who did what, to what, from where, and whether it was allowed.

Never stores document text, file contents or AI answers: only identifiers and outcomes.
"""

import logging
import uuid

from fastapi import Request
from sqlalchemy.orm import Session

from app.core.db import SessionLocal
from app.models import AuditEvent, User

log = logging.getLogger("modai.audit")


def client_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    return request.client.host if request.client else None


def record(
    db: Session,
    action: str,
    *,
    actor: User | None = None,
    actor_email: str | None = None,
    target_type: str | None = None,
    target_id: object = None,
    workspace_id: uuid.UUID | None = None,
    request: Request | None = None,
    outcome: str = "success",
    details: dict | None = None,
) -> None:
    """Add an event to the caller's transaction (it is written when the caller commits)."""
    db.add(
        AuditEvent(
            actor_id=actor.id if actor else None,
            actor_email=actor.email if actor else actor_email,
            action=action,
            target_type=target_type,
            target_id=str(target_id) if target_id is not None else None,
            workspace_id=workspace_id,
            ip=client_ip(request),
            outcome=outcome,
            details=details or {},
        )
    )
    log.info("audit", extra={"action": action, "outcome": outcome, "target_type": target_type})


def record_now(action: str, **kw) -> None:
    """Write immediately in its own transaction: for denials and failures, whose request rolls back."""
    with SessionLocal() as s:
        record(s, action, **kw)
        s.commit()
