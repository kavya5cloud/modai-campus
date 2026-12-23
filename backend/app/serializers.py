"""Plain-dict serializers for API responses."""

from app.models import (
    Activity,
    Collection,
    Comment,
    Document,
    DocumentVersion,
    Membership,
    Project,
    Source,
    User,
    Workflow,
    WorkflowRun,
    Workspace,
)
from app.services import trust


def _iso(dt):
    return dt.isoformat() if dt else None


def user(u: User) -> dict:
    return {
        "id": str(u.id), "email": u.email, "name": u.name, "campus_role": u.campus_role,
        "admin_role": u.admin_role, "auth_provider": u.auth_provider,
    }


def user_admin(u: User) -> dict:
    """For the admin console: account facts only, never content."""
    return {
        **user(u), "status": u.status, "org_unit_id": str(u.org_unit_id) if u.org_unit_id else None,
        "created_at": _iso(u.created_at), "last_login_at": _iso(u.last_login_at), "has_password": bool(u.password_hash),
    }


def workspace(w: Workspace, role: str | None = None) -> dict:
    return {
        "id": str(w.id), "name": w.name, "kind": w.kind, "role": role, "description": w.description,
        "org_unit_id": str(w.org_unit_id) if w.org_unit_id else None, "created_at": _iso(w.created_at),
    }


def member(m: Membership) -> dict:
    return {"id": str(m.id), "role": m.role, "user": user(m.user), "joined_at": _iso(m.created_at)}


def project(p: Project, doc_count: int | None = None) -> dict:
    return {
        "id": str(p.id), "name": p.name, "description": p.description, "color": p.color, "archived": p.archived,
        "created_at": _iso(p.created_at), "updated_at": _iso(p.updated_at), "document_count": doc_count,
    }


def document_summary(d: Document, permission: str | None = None) -> dict:
    return {
        "id": str(d.id), "title": d.title, "icon": d.icon, "project_id": str(d.project_id) if d.project_id else None,
        "folder_id": str(d.folder_id) if d.folder_id else None, "visibility": d.visibility, "is_template": d.is_template,
        "excerpt": d.content_text[:180], "version": d.version, "created_by": str(d.created_by) if d.created_by else None,
        "created_at": _iso(d.created_at), "updated_at": _iso(d.updated_at), "permission": permission,
        "trust": trust.summary(d),
    }


def document(d: Document, permission: str) -> dict:
    return {**document_summary(d, permission), "content_json": d.content_json, "content_md": d.content_md}


def version(v: DocumentVersion, full: bool = False) -> dict:
    out = {"id": str(v.id), "version": v.version, "title": v.title, "label": v.label, "created_by": str(v.created_by) if v.created_by else None, "created_at": _iso(v.created_at)}
    if full:
        out.update(content_json=v.content_json, content_md=v.content_md)
    return out


def comment(c: Comment) -> dict:
    return {
        "id": str(c.id), "parent_id": str(c.parent_id) if c.parent_id else None, "body": c.body, "anchor_text": c.anchor_text,
        "resolved": c.resolved, "created_at": _iso(c.created_at), "author": user(c.user) if c.user else None,
    }


def collection(c: Collection, count: int | None = None) -> dict:
    return {
        "id": str(c.id), "name": c.name, "description": c.description, "created_at": _iso(c.created_at), "source_count": count,
        "published": bool(c.published), "audience": c.audience or {"roles": [], "org_units": []}, "published_at": _iso(c.published_at),
    }


def source(s: Source) -> dict:
    return {
        "id": str(s.id), "kind": s.kind, "title": s.title, "filename": s.filename, "mime_type": s.mime_type, "size_bytes": s.size_bytes,
        "status": s.status, "error": s.error, "page_count": s.page_count, "char_count": s.char_count, "summary": s.summary,
        "collection_id": str(s.collection_id) if s.collection_id else None, "document_id": str(s.document_id) if s.document_id else None,
        "created_at": _iso(s.created_at), "indexed_at": _iso(s.indexed_at), "visibility": s.visibility,
        "created_by": str(s.created_by) if s.created_by else None,
    }


def activity(a: Activity) -> dict:
    return {
        "id": str(a.id), "verb": a.verb, "object_type": a.object_type, "object_id": str(a.object_id) if a.object_id else None,
        "summary": a.summary, "created_at": _iso(a.created_at), "actor": user(a.actor) if a.actor else None,
    }


def workflow(w: Workflow) -> dict:
    return {
        "id": str(w.id), "name": w.name, "description": w.description, "inputs": w.inputs, "steps": w.steps,
        "builtin": bool(w.builtin_key), "created_at": _iso(w.created_at), "updated_at": _iso(w.updated_at),
    }


def run(r: WorkflowRun, name: str | None = None) -> dict:
    return {
        "id": str(r.id), "workflow_id": str(r.workflow_id), "workflow_name": name, "status": r.status, "inputs": r.inputs,
        "step_results": r.step_results, "output": r.output, "output_document_id": str(r.output_document_id) if r.output_document_id else None,
        "error": r.error, "created_at": _iso(r.created_at), "started_at": _iso(r.started_at), "finished_at": _iso(r.finished_at),
    }
