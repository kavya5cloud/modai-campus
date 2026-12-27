"""Model Context Protocol (MCP) server: lets AI agents (Claude Code, Codex, IDE assistants, your own
scripts) search, ask, read and write the workspace, on your own servers.

Streamable HTTP transport, JSON responses: POST /api/mcp with a JSON-RPC message.

Security model:
- Authenticated only by a personal access token (Authorization: Bearer modai_...). Session cookies
  are ignored here, so the browser CSRF guard does not apply to this path.
- A token acts as its owner and never more: the same membership, document visibility, private-file
  and Knowledge Hub audience checks as the web app, narrowed further by the token's scope (read or
  write) and optional workspace.
- Every tool call is written to the audit log (tool name and ids only, never content).
- Requests from a browser Origin other than the configured ones are refused (DNS-rebinding defence).
"""

import base64
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import AppError
from app.core.security import hash_token
from app.models import ApiToken, Document, Invoice, Membership, User, Workspace
from app.services import ai_ops, audit, business, invoices, pdf, retrieval, trust
from app.services.documents import create_document, update_document
from app.services.llm import get_llm
from app.services.permissions import document_permission, hub_collection_ids, require_document, require_role, visible_documents_clause
from app.services.text import plain_excerpt

router = APIRouter(prefix="/api/mcp", tags=["mcp"])

PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
SERVER_INSTRUCTIONS = (
    "modAI is your organisation's self-hosted knowledge workspace. Use search_knowledge to find passages "
    "(each result has a source id, a title to cite and a trust status; prefer verified pages), ask for a cited answer, list_documents and read_document "
    "to read pages, and create_document / update_document to write, create_invoice to draft an invoice (both need a write token), and "
    "export_pdf to get either as a PDF. Everything you see "
    "is limited to what the token's owner may read."
)
MAX_DOC_CHARS = 200_000
TRUST_NOTE = {"verified": " (verified)", "review_due": " (review overdue: may be outdated)", "changed": " (edited since last verified)"}


class ToolError(Exception):
    """A tool failed in a way the agent should see (returned as isError, not a protocol error)."""


def _unauthorized(message: str) -> JSONResponse:
    return JSONResponse(
        status_code=401,
        content={"error": {"code": "unauthorized", "message": message}},
        headers={"WWW-Authenticate": 'Bearer realm="modai", error="invalid_token"'},
    )


def _allowed_origin(origin: str | None) -> bool:
    if not origin:
        return True  # agents and scripts send no Origin
    s = get_settings()
    allowed = {o.rstrip("/") for o in s.cors_origins}
    if s.public_url:
        allowed.add(s.public_url.rstrip("/"))
    return origin.rstrip("/") in allowed


def _token(request: Request, db: Session) -> ApiToken | None:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        return None
    t = db.scalar(select(ApiToken).where(ApiToken.token_hash == hash_token(header[7:].strip())))
    now = datetime.now(timezone.utc)
    if not t or t.revoked_at or t.expires_at <= now or t.user.status != "active":
        return None
    if not t.last_used_at or now - t.last_used_at > timedelta(minutes=5):
        t.last_used_at = now
        db.commit()
    return t


# ---------------------------------------------------------------- tool context


class Ctx:
    def __init__(self, db: Session, token: ApiToken, request: Request):
        self.db, self.token, self.request = db, token, request
        self.user: User = token.user

    def memberships(self) -> list[Membership]:
        q = select(Membership).where(Membership.user_id == self.user.id)
        if self.token.workspace_id:
            q = q.where(Membership.workspace_id == self.token.workspace_id)
        return list(self.db.scalars(q).all())

    def member(self, workspace_id: str | None) -> Membership:
        ms = self.memberships()
        if workspace_id:
            try:
                wid = uuid.UUID(str(workspace_id))
            except ValueError as exc:
                raise ToolError("workspace_id is not a valid id. Call list_workspaces to see yours.") from exc
            m = next((m for m in ms if m.workspace_id == wid), None)
            if not m:
                raise ToolError("Workspace not found, or this token can't use it. Call list_workspaces.")
            return m
        if len(ms) == 1:
            return ms[0]
        personal = next((m for m in ms if m.workspace.kind == "personal"), None)
        if personal:
            return personal
        if ms:
            return ms[0]
        raise ToolError("This account doesn't belong to any workspace yet.")

    def require_write(self) -> None:
        if self.token.scope != "write":
            raise ToolError("This token is read-only. Create a token with write access to change documents.")

    def document(self, document_id: str, minimum: str = "view") -> tuple[Document, Membership]:
        try:
            did = uuid.UUID(str(document_id))
        except ValueError as exc:
            raise ToolError("document_id is not a valid id.") from exc
        doc = self.db.get(Document, did)
        allowed = {m.workspace_id: m for m in self.memberships()}
        if not doc or doc.workspace_id not in allowed:
            raise ToolError("Document not found.")
        try:
            return require_document(self.db, did, allowed[doc.workspace_id], minimum), allowed[doc.workspace_id]
        except AppError as exc:
            raise ToolError(getattr(exc, "message", None) or str(exc)) from exc


# ---------------------------------------------------------------- tools


def _str(args: dict, key: str, required: bool = True, max_len: int = 2000) -> str | None:
    v = args.get(key)
    if v is None or (isinstance(v, str) and not v.strip()):
        if required:
            raise ToolError(f"'{key}' is required.")
        return None
    if not isinstance(v, str):
        raise ToolError(f"'{key}' must be a string.")
    if len(v) > max_len:
        raise ToolError(f"'{key}' is too long (max {max_len} characters).")
    return v


def _limit(args: dict, default: int, maximum: int) -> int:
    try:
        return max(1, min(maximum, int(args.get("limit", default))))
    except (TypeError, ValueError):
        return default


def tool_list_workspaces(ctx: Ctx, args: dict) -> dict:
    items = [
        {"id": str(m.workspace_id), "name": m.workspace.name, "kind": m.workspace.kind, "role": m.role}
        for m in ctx.memberships()
    ]
    text = "\n".join(f"- {w['name']} ({w['kind']}, you are {w['role']}): {w['id']}" for w in items) or "No workspaces."
    return {"text": text, "structured": {"workspaces": items}}


def _search(ctx: Ctx, args: dict, k: int) -> tuple[Membership, list[retrieval.Hit]]:
    query = _str(args, "query", max_len=1000)
    member = ctx.member(args.get("workspace_id"))
    include_hub = args.get("include_hub", True) is not False
    hub = hub_collection_ids(ctx.db, ctx.user) if include_hub else None
    return member, retrieval.search(ctx.db, member.workspace_id, ctx.user.id, query, k=k, hub_collection_ids=hub)


def tool_search_knowledge(ctx: Ctx, args: dict) -> dict:
    member, hits = _search(ctx, args, _limit(args, 8, 20))
    results = [
        {
            "n": i,
            "title": h.title,
            "heading": h.heading,
            "page": h.page,
            "source_id": h.source_id,
            "document_id": h.document_id,
            "from_knowledge_hub": h.hub,
            "trust": h.trust,
            "excerpt": plain_excerpt(h.content)[:900],
        }
        for i, h in enumerate(hits, 1)
    ]
    if not results:
        text = f"No matching passages in “{member.workspace.name}”" + (" or the Knowledge Hub." if args.get("include_hub", True) is not False else ".")
    else:
        text = "\n\n".join(
            f"[{r['n']}] {r['title']}" + (f" · {r['heading']}" if r["heading"] else "") + (f" · p.{r['page']}" if r["page"] else "")
            + (" (Knowledge Hub)" if r["from_knowledge_hub"] else "") + TRUST_NOTE.get(r["trust"] or "", "") + f"\n{r['excerpt']}"
            for r in results
        )
    return {"text": text, "structured": {"workspace_id": str(member.workspace_id), "results": results},
            "audit": {"workspace_id": member.workspace_id, "details": {"results": len(results)}}}


def tool_ask(ctx: Ctx, args: dict) -> dict:
    question = _str(args, "question", max_len=4000)
    member, hits = _search(ctx, {**args, "query": question}, 8)
    answer = "".join(ai_ops.answer(business.inform(get_llm(), business.background(ctx.db, member.workspace_id)), question, [], hits, workspace_hint=f"Workspace “{member.workspace.name}”."))
    sources = [{"n": i, "title": h.title, "source_id": h.source_id, "document_id": h.document_id, "from_knowledge_hub": h.hub}
               for i, h in enumerate(hits, 1)]
    listing = "\n".join(f"[{s['n']}] {s['title']}" for s in sources)
    return {"text": answer + (f"\n\nSources:\n{listing}" if sources else ""),
            "structured": {"answer": answer, "sources": sources},
            "audit": {"workspace_id": member.workspace_id, "details": {"sources": [s["source_id"] for s in sources]}}}


def tool_list_documents(ctx: Ctx, args: dict) -> dict:
    member = ctx.member(args.get("workspace_id"))
    q = select(Document).where(Document.workspace_id == member.workspace_id, Document.is_template.is_(False),
                               visible_documents_clause(ctx.user.id))
    text_filter = _str(args, "query", required=False, max_len=200)
    if text_filter:
        q = q.where(Document.title.ilike(f"%{text_filter}%"))
    docs = ctx.db.scalars(q.order_by(Document.updated_at.desc()).limit(_limit(args, 25, 100))).all()
    items = [{"id": str(d.id), "title": d.title, "updated_at": d.updated_at.isoformat(), "version": d.version} for d in docs]
    text = "\n".join(f"- {d['title']} (updated {d['updated_at'][:10]}): {d['id']}" for d in items) or "No documents."
    return {"text": text, "structured": {"workspace_id": str(member.workspace_id), "documents": items},
            "audit": {"workspace_id": member.workspace_id}}


def tool_read_document(ctx: Ctx, args: dict) -> dict:
    doc, member = ctx.document(_str(args, "document_id", max_len=64))
    body = doc.content_md or ""
    truncated = len(body) > MAX_DOC_CHARS
    return {
        "text": f"# {doc.title}{TRUST_NOTE.get(trust.status(doc), '')}\n\n{body[:MAX_DOC_CHARS]}" + ("\n\n[truncated]" if truncated else ""),
        "structured": {"id": str(doc.id), "title": doc.title, "version": doc.version, "workspace_id": str(doc.workspace_id),
                       "trust": trust.summary(doc),
                       "permission": document_permission(ctx.db, doc, member), "content_markdown": body[:MAX_DOC_CHARS],
                       "truncated": truncated},
        "audit": {"workspace_id": doc.workspace_id, "target": doc.id},
    }


def tool_create_document(ctx: Ctx, args: dict) -> dict:
    ctx.require_write()
    member = ctx.member(args.get("workspace_id"))
    try:
        require_role(member, "editor")
    except AppError as exc:
        raise ToolError(getattr(exc, "message", None) or str(exc)) from exc
    title = _str(args, "title", max_len=500)
    body = _str(args, "content_markdown", required=False, max_len=MAX_DOC_CHARS) or ""
    visibility = "private" if args.get("private") is True else "workspace"
    doc = create_document(ctx.db, member, title=title, content_md=body, visibility=visibility)
    return {"text": f"Created “{doc.title}” ({doc.id}), version {doc.version}.",
            "structured": {"id": str(doc.id), "title": doc.title, "version": doc.version, "workspace_id": str(doc.workspace_id)},
            "audit": {"workspace_id": doc.workspace_id, "target": doc.id}}


def tool_update_document(ctx: Ctx, args: dict) -> dict:
    ctx.require_write()
    doc, member = ctx.document(_str(args, "document_id", max_len=64), "edit")
    title = _str(args, "title", required=False, max_len=500)
    body = _str(args, "content_markdown", required=False, max_len=MAX_DOC_CHARS)
    if title is None and body is None:
        raise ToolError("Give a new title, new content_markdown, or both.")
    base = args.get("base_version")
    if base is not None and not isinstance(base, int):
        raise ToolError("base_version must be an integer (the version you read).")
    try:
        doc = update_document(ctx.db, doc, member, base_version=base, title=title, content_md=body)
    except AppError as exc:
        raise ToolError(getattr(exc, "message", None) or str(exc)) from exc
    return {"text": f"Saved “{doc.title}”, now version {doc.version}. Earlier versions stay in its history.",
            "structured": {"id": str(doc.id), "title": doc.title, "version": doc.version},
            "audit": {"workspace_id": doc.workspace_id, "target": doc.id}}


INVOICE_FIELDS = ("customer", "items", "currency", "issue_date", "due_date", "discount_percent", "discount_amount", "tax_label", "tax_rate", "notes")


def tool_create_invoice(ctx: Ctx, args: dict) -> dict:
    ctx.require_write()
    member = ctx.member(args.get("workspace_id"))
    try:
        require_role(member, "editor")
        found = {k: args[k] for k in INVOICE_FIELDS if args.get(k) is not None}
        if isinstance(found.get("customer"), str):
            found["customer"] = {"name": found["customer"]}
        for key in ("issue_date", "due_date"):
            if key in found:
                found[key] = datetime.strptime(str(found[key]), "%Y-%m-%d").date()
        data = invoices.build(member, invoices.get_profile(ctx.db, member.workspace_id), {"customer": {}, "items": [], **found})
        inv = invoices.create(ctx.db, member, data)
    except AppError as exc:
        raise ToolError(exc.message) from exc
    except ValueError as exc:
        raise ToolError("Dates must look like 2027-01-31.") from exc
    out = invoices.out(inv)
    return {"text": f"Created draft invoice {inv.number} for {inv.customer_name}: total {out['total_text']}, due {out['due_date']}. Id: {inv.id}. A person should review it before it is sent.",
            "structured": {k: out[k] for k in ("id", "number", "status", "customer_name", "currency", "total", "due_date", "totals")},
            "audit": {"workspace_id": inv.workspace_id, "details": {"invoice": str(inv.id)}}}


def tool_list_invoices(ctx: Ctx, args: dict) -> dict:
    member = ctx.member(args.get("workspace_id"))
    rows = ctx.db.scalars(select(Invoice).where(Invoice.workspace_id == member.workspace_id)
                          .order_by(Invoice.created_at.desc()).limit(_limit(args, 25, 100))).all()
    items = [invoices.out(i, full=False) for i in rows]
    text = "\n".join(f"- {i['number']} {i['customer_name']}: {i['total_text']}, {'overdue' if i['overdue'] else i['status']}, due {i['due_date']}: {i['id']}" for i in items)
    return {"text": text or "No invoices.", "structured": {"workspace_id": str(member.workspace_id), "invoices": items}, "audit": {"workspace_id": member.workspace_id}}


def tool_export_pdf(ctx: Ctx, args: dict) -> dict:
    did, iid = _str(args, "document_id", required=False, max_len=64), _str(args, "invoice_id", required=False, max_len=64)
    if bool(did) == bool(iid):
        raise ToolError("Give either document_id or invoice_id.")
    try:
        if did:
            doc, _ = ctx.document(did)
            title, workspace_id, target = doc.title, doc.workspace_id, doc.id
            data = pdf.from_markdown(doc.title or "Untitled", doc.content_md or "")
        else:
            try:
                inv = ctx.db.get(Invoice, uuid.UUID(iid))
            except ValueError as exc:
                raise ToolError("invoice_id is not a valid id.") from exc
            if not inv or inv.workspace_id not in {m.workspace_id for m in ctx.memberships()}:
                raise ToolError("Invoice not found.")
            title, workspace_id, target = inv.number, inv.workspace_id, None
            data = invoices.to_pdf(inv)
    except pdf.PDFError as exc:
        raise ToolError(str(exc)) from exc
    name = pdf.filename(title)
    return {"text": f"{name} ({len(data)} bytes) is attached.",
            "content": [{"type": "resource", "resource": {"uri": f"modai://pdf/{did or iid}/{name}", "mimeType": "application/pdf", "blob": base64.b64encode(data).decode()}}],
            "audit": {"workspace_id": workspace_id, "target": target, "details": {"invoice": iid} if iid else {}}}


_WS = {"type": "string", "description": "Workspace id from list_workspaces. Optional: defaults to the token's workspace or your personal one."}

TOOLS: dict[str, dict[str, Any]] = {
    "list_workspaces": {
        "fn": tool_list_workspaces, "write": False,
        "description": "List the workspaces this token can use, with your role in each.",
        "schema": {"type": "object", "properties": {}},
    },
    "search_knowledge": {
        "fn": tool_search_knowledge, "write": False,
        "description": "Search documents and uploaded files (and Knowledge Hub collections shared with you). Returns ranked passages with titles and ids to cite.",
        "schema": {"type": "object", "required": ["query"], "properties": {
            "query": {"type": "string", "description": "What to look for, in plain words."},
            "workspace_id": _WS,
            "include_hub": {"type": "boolean", "description": "Also search Knowledge Hub collections shared with you. Default true."},
            "limit": {"type": "integer", "minimum": 1, "maximum": 20},
        }},
    },
    "ask": {
        "fn": tool_ask, "write": False,
        "description": "Answer a question from the workspace's own knowledge using the organisation's self-hosted model, with numbered citations.",
        "schema": {"type": "object", "required": ["question"], "properties": {
            "question": {"type": "string"}, "workspace_id": _WS,
            "include_hub": {"type": "boolean", "description": "Also use Knowledge Hub collections. Default true."},
        }},
    },
    "list_documents": {
        "fn": tool_list_documents, "write": False,
        "description": "List documents in a workspace, most recently updated first, optionally filtered by title.",
        "schema": {"type": "object", "properties": {
            "workspace_id": _WS, "query": {"type": "string", "description": "Text the title must contain."},
            "limit": {"type": "integer", "minimum": 1, "maximum": 100},
        }},
    },
    "read_document": {
        "fn": tool_read_document, "write": False,
        "description": "Read a document as Markdown, with its current version number (pass it to update_document).",
        "schema": {"type": "object", "required": ["document_id"], "properties": {"document_id": {"type": "string"}}},
    },
    "create_document": {
        "fn": tool_create_document, "write": True,
        "description": "Create a document from Markdown. Needs a write token and the editor role.",
        "schema": {"type": "object", "required": ["title"], "properties": {
            "title": {"type": "string"}, "content_markdown": {"type": "string"}, "workspace_id": _WS,
            "private": {"type": "boolean", "description": "Only you can see it. Default false (whole workspace)."},
        }},
    },
    "update_document": {
        "fn": tool_update_document, "write": True,
        "description": "Replace a document's title and/or Markdown content. Pass base_version from read_document so someone else's newer edit is never overwritten. Every save is kept in the document's history.",
        "schema": {"type": "object", "required": ["document_id"], "properties": {
            "document_id": {"type": "string"}, "title": {"type": "string"}, "content_markdown": {"type": "string"},
            "base_version": {"type": "integer"},
        }},
    },
    "create_invoice": {
        "fn": tool_create_invoice, "write": True,
        "description": "Create a draft invoice. Totals, tax and the invoice number are worked out by modAI; the seller's details and default terms come from the workspace. Only use prices the person gave you. Needs a write token and the editor role.",
        "schema": {"type": "object", "required": ["customer", "items"], "properties": {
            "customer": {"type": "object", "required": ["name"], "properties": {
                "name": {"type": "string"}, "address": {"type": "string"}, "email": {"type": "string"}, "tax_id": {"type": "string"}}},
            "items": {"type": "array", "minItems": 1, "items": {"type": "object", "required": ["description", "unit_price"], "properties": {
                "description": {"type": "string"}, "quantity": {"type": "number"}, "unit": {"type": "string", "description": "e.g. hours"},
                "unit_price": {"type": "number", "description": "Price of one unit, before tax."}}}},
            "currency": {"type": "string", "description": "Three-letter code, e.g. INR."},
            "issue_date": {"type": "string", "description": "YYYY-MM-DD. Default today."}, "due_date": {"type": "string", "description": "YYYY-MM-DD."},
            "tax_label": {"type": "string", "description": "e.g. GST"}, "tax_rate": {"type": "number", "description": "Percent."},
            "discount_percent": {"type": "number"}, "discount_amount": {"type": "number"}, "notes": {"type": "string"}, "workspace_id": _WS,
        }},
    },
    "list_invoices": {
        "fn": tool_list_invoices, "write": False,
        "description": "List a workspace's invoices, newest first, with status, total and due date.",
        "schema": {"type": "object", "properties": {"workspace_id": _WS, "limit": {"type": "integer", "minimum": 1, "maximum": 100}}},
    },
    "export_pdf": {
        "fn": tool_export_pdf, "write": False,
        "description": "Get a document or an invoice as a PDF file.",
        "schema": {"type": "object", "properties": {"document_id": {"type": "string"}, "invoice_id": {"type": "string"}}},
    },
}


def _tool_list(token: ApiToken) -> list[dict]:
    return [
        {"name": name, "description": t["description"], "inputSchema": t["schema"],
         "annotations": {"readOnlyHint": not t["write"]}}
        for name, t in TOOLS.items()
        if token.scope == "write" or not t["write"]
    ]


# ---------------------------------------------------------------- JSON-RPC


def _result(id_, result: dict) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "result": result}


def _error(id_, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": message}}


def _call_tool(ctx: Ctx, params: dict) -> dict:
    name = params.get("name")
    args = params.get("arguments") or {}
    tool = TOOLS.get(name) if isinstance(name, str) else None
    if not tool or not isinstance(args, dict):
        raise ValueError(f"Unknown tool: {name}")
    try:
        out = tool["fn"](ctx, args)
    except ToolError as exc:
        audit.record_now(f"mcp.{name}", actor=ctx.user, target_type="api_token", target_id=ctx.token.id,
                         request=ctx.request, outcome="failure", details={"tool": name, "reason": str(exc)[:200]})
        return {"content": [{"type": "text", "text": str(exc)}], "isError": True}
    a = out.get("audit", {})
    audit.record(ctx.db, f"mcp.{name}", actor=ctx.user, target_type="document" if a.get("target") else "api_token",
                 target_id=a.get("target") or ctx.token.id, workspace_id=a.get("workspace_id"), request=ctx.request,
                 details={"tool": name, "token_id": str(ctx.token.id), **a.get("details", {})})
    ctx.db.commit()
    result: dict[str, Any] = {"content": [{"type": "text", "text": out["text"]}, *out.get("content", [])]}
    if "structured" in out:
        result["structuredContent"] = out["structured"]
    return result


@router.post("")
async def mcp_endpoint(request: Request, db: Session = Depends(get_db)):
    if not _allowed_origin(request.headers.get("origin")):
        return JSONResponse(status_code=403, content={"error": {"code": "origin", "message": "Origin not allowed."}})
    token = _token(request, db)
    if token is None:
        return _unauthorized("A valid modAI access token is required (Authorization: Bearer modai_...).")
    try:
        msg = await request.json()
    except Exception:  # noqa: BLE001
        return JSONResponse(_error(None, -32700, "Parse error"), status_code=400)
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return JSONResponse(_error(msg.get("id") if isinstance(msg, dict) else None, -32600, "Invalid request"), status_code=400)

    method, params, id_ = msg["method"], msg.get("params") or {}, msg.get("id")
    if id_ is None:  # notification (e.g. notifications/initialized): accept, no body
        return Response(status_code=202)

    if method == "initialize":
        asked = params.get("protocolVersion")
        version = asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0]
        return JSONResponse(_result(id_, {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "modai", "title": "modAI", "version": "0.3.0"},
            "instructions": SERVER_INSTRUCTIONS,
        }))
    if method == "ping":
        return JSONResponse(_result(id_, {}))
    if method == "tools/list":
        return JSONResponse(_result(id_, {"tools": _tool_list(token)}))
    if method == "tools/call":
        try:
            from starlette.concurrency import run_in_threadpool

            return JSONResponse(_result(id_, await run_in_threadpool(_call_tool, Ctx(db, token, request), params)))
        except ValueError as exc:
            return JSONResponse(_error(id_, -32602, str(exc)))
    return JSONResponse(_error(id_, -32601, f"Method not found: {method}"))


@router.get("")
def mcp_stream_not_offered():
    # This server answers every request directly; it offers no server-initiated stream.
    return Response(status_code=405, headers={"Allow": "POST"})
