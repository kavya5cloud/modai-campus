"""Trusted knowledge: owners, verification and review periods for documents, and the review queue."""

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.db import get_db
from app.core.errors import Forbidden, NotFound
from app.deps import workspace_member
from app.models import Document, Membership
from app.services import activity, audit, trust
from app.services.permissions import document_permission, require_document, role_at_least, visible_documents_clause

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["trust"])

_UNSET = object()


class TrustIn(BaseModel):
    # Send only what changes. owner_id: a workspace member, or null for no owner.
    owner_id: uuid.UUID | None = Field(default=_UNSET)  # type: ignore[assignment]
    # How often the page must be re-verified, in days (7 to 730), or null for never.
    review_interval_days: int | None = Field(default=_UNSET, ge=7, le=730)  # type: ignore[assignment]


def _may_verify(db: Session, doc: Document, member: Membership) -> bool:
    perm = document_permission(db, doc, member)
    return perm in ("edit", "manage") or doc.owner_id == member.user_id


@router.post("/documents/{document_id}/verify")
def verify(document_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Confirm the page is correct as it stands now (its current version)."""
    doc = require_document(db, document_id, member)
    if not _may_verify(db, doc, member):
        raise Forbidden("Only the page's owner or people who can edit it can verify it.")
    doc.verified_at, doc.verified_by, doc.verified_version = datetime.now(timezone.utc), member.user_id, doc.version
    activity.record(db, member.workspace_id, member.user_id, "verified", "document", doc.id, f"verified “{doc.title}”")
    audit.record(db, "document.verify", actor=member.user, target_type="document", target_id=doc.id,
                 workspace_id=member.workspace_id, request=request, details={"version": doc.version})
    db.commit()
    return S.document_summary(doc, document_permission(db, doc, member))


@router.delete("/documents/{document_id}/verify")
def unverify(document_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Withdraw verification, e.g. when the page is known to be wrong."""
    doc = require_document(db, document_id, member)
    if not _may_verify(db, doc, member):
        raise Forbidden("Only the page's owner or people who can edit it can change its verification.")
    doc.verified_at = doc.verified_by = doc.verified_version = None
    audit.record(db, "document.unverify", actor=member.user, target_type="document", target_id=doc.id,
                 workspace_id=member.workspace_id, request=request)
    db.commit()
    return S.document_summary(doc, document_permission(db, doc, member))


@router.put("/documents/{document_id}/trust")
def set_trust(document_id: uuid.UUID, body: TrustIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    doc = require_document(db, document_id, member, "edit")
    changes: dict = {}
    if body.owner_id is not _UNSET:
        if body.owner_id is not None:
            owner = db.scalar(select(Membership).where(Membership.workspace_id == member.workspace_id, Membership.user_id == body.owner_id))
            if not owner:
                raise NotFound("The new owner must be a member of this workspace.")
        doc.owner_id = body.owner_id
        changes["owner_id"] = str(body.owner_id) if body.owner_id else None
    if body.review_interval_days is not _UNSET:
        doc.review_interval_days = body.review_interval_days
        changes["review_interval_days"] = body.review_interval_days
    if changes:
        audit.record(db, "document.trust", actor=member.user, target_type="document", target_id=doc.id,
                     workspace_id=member.workspace_id, request=request, details=changes)
        db.commit()
    return S.document_summary(doc, document_permission(db, doc, member))


@router.get("/review-queue")
def review_queue(mine: bool = False, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Pages that need attention: overdue for review, or edited since they were verified.

    Also returns the workspace's trust health: how many visible pages are in each status.
    """
    q = select(Document).where(
        Document.workspace_id == member.workspace_id, Document.is_template.is_(False), visible_documents_clause(member.user_id)
    )
    if mine:
        q = q.where(Document.owner_id == member.user_id)
    docs = db.scalars(q.limit(5000)).all()
    counts = dict.fromkeys(trust.STATUSES, 0)
    queue = []
    for d in docs:
        st = trust.status(d)
        counts[st] += 1
        if st in ("review_due", "changed"):
            queue.append(d)
    order = {"review_due": 0, "changed": 1}
    queue.sort(key=lambda d: (order[trust.status(d)], trust.review_due_at(d) or d.updated_at))
    total = len(docs)
    return {
        "counts": counts,
        "total": total,
        "verified_share": round(counts["verified"] / total, 3) if total else None,
        "items": [S.document_summary(d, document_permission(db, d, member)) for d in queue[:200]],
        "can_manage": role_at_least(member.role, "editor"),
    }
