"""Workspace roles and document-level access control.

Rules:
- A user sees nothing in a workspace they are not a member of (404, never 403, to avoid leaking existence).
- Roles: viewer < editor < admin < owner. Viewers are read-only everywhere.
- Documents with visibility "workspace" are visible to all members; "private" ones only to their creator
  and to users they are explicitly shared with. Admins do not get implicit access to private documents.
- A share grants at most what the member's role allows (a viewer shared "edit" can still only view).
"""

import uuid

from sqlalchemy import and_, exists, or_, select
from sqlalchemy.orm import Session

from app.core.errors import Forbidden, NotFound
from app.models import ROLES, Document, DocumentShare, Membership

PERMS = ("none", "view", "comment", "edit", "manage")


def role_at_least(role: str, minimum: str) -> bool:
    return ROLES.index(role) >= ROLES.index(minimum)


def require_role(member: Membership, minimum: str) -> None:
    if not role_at_least(member.role, minimum):
        raise Forbidden(f"This action requires the {minimum} role.")


def _cap(perm: str, role: str) -> str:
    """Limit a permission by workspace role."""
    if role == "viewer":
        return "view" if PERMS.index(perm) >= PERMS.index("view") else perm
    return perm


def document_permission(db: Session, doc: Document, member: Membership) -> str:
    if doc.workspace_id != member.workspace_id or doc.deleted_at is not None:
        return "none"
    if doc.created_by == member.user_id:
        return _cap("manage", member.role)
    share = db.scalar(
        select(DocumentShare).where(
            DocumentShare.document_id == doc.id, DocumentShare.user_id == member.user_id
        )
    )
    if doc.visibility == "workspace":
        base = "manage" if role_at_least(member.role, "admin") else "edit"
        if share and PERMS.index(share.permission) > PERMS.index(base):
            base = share.permission
        return _cap(base, member.role)
    if share:
        return _cap(share.permission, member.role)
    return "none"


def require_document(db: Session, doc_id: uuid.UUID, member: Membership, minimum: str = "view") -> Document:
    doc = db.get(Document, doc_id)
    perm = document_permission(db, doc, member) if doc else "none"
    if perm == "none":
        raise NotFound("Document not found.")
    if PERMS.index(perm) < PERMS.index(minimum):
        raise Forbidden("You don't have permission to do that with this document.")
    return doc


def visible_documents_clause(user_id: uuid.UUID):
    """SQL predicate selecting documents the user may view (workspace filter applied separately)."""
    shared = exists().where(
        and_(DocumentShare.document_id == Document.id, DocumentShare.user_id == user_id)
    )
    return and_(
        Document.deleted_at.is_(None),
        or_(Document.visibility == "workspace", Document.created_by == user_id, shared),
    )
