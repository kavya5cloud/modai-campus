"""Trusted knowledge: ownership, verification and review dates for documents.

A document's trust status is derived, never stored, so it is always current:
- unverified: nobody has verified it yet
- review_due: verified, but its review period has passed
- changed: verified, then edited since (the edit hasn't been verified)
- verified: verified at its current version, within its review period
"""

from datetime import datetime, timedelta, timezone

from app.models import Document

STATUSES = ("unverified", "review_due", "changed", "verified")
# Search ranking nudges: verified pages rank a little higher, overdue ones a little lower.
RANK_WEIGHT = {"verified": 1.12, "changed": 1.0, "unverified": 1.0, "review_due": 0.9}


def review_due_at(doc: Document) -> datetime | None:
    if not doc.verified_at or not doc.review_interval_days:
        return None
    return doc.verified_at + timedelta(days=doc.review_interval_days)


def status(doc: Document, now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    if not doc.verified_at:
        return "unverified"
    due = review_due_at(doc)
    if due and now >= due:
        return "review_due"
    if doc.verified_version is not None and doc.version > doc.verified_version:
        return "changed"
    return "verified"


def summary(doc: Document) -> dict:
    due = review_due_at(doc)
    return {
        "status": status(doc),
        "owner_id": str(doc.owner_id) if doc.owner_id else None,
        "verified_at": doc.verified_at.isoformat() if doc.verified_at else None,
        "verified_by": str(doc.verified_by) if doc.verified_by else None,
        "verified_version": doc.verified_version,
        "review_interval_days": doc.review_interval_days,
        "review_due_at": due.isoformat() if due else None,
    }
