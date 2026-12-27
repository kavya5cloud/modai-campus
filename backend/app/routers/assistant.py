"""MODAI assistant: workspace-aware chat and document actions, streamed as Server-Sent Events.

Event stream (one JSON object per `data:` line):
  {"type": "step", "id", "label", "items", "state"}   progress of the company brain; a repeated id replaces it
  {"type": "sources", "citations": [...]}   retrieved, access-checked passages, numbered [n]
  {"type": "delta", "text": "..."}          incremental answer text
  {"type": "document", "id": "..."}         a document created from the result
  {"type": "error", "message": "..."}
  {"type": "done", "message_id": "..."}
"""

import json
import logging
import re
import uuid
from collections.abc import Iterator
from datetime import datetime, timezone
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.core.config import ON_VERCEL, get_settings
from app.core.db import SessionLocal, get_db
from app.core.errors import AppError, NotFound
from app.deps import workspace_member
from app.models import Conversation, Membership, Message, User
from app.services import agents as agent_registry
from app.services import ai_connection, ai_ops, audit, brain, business, makers, pdf, platform, retrieval
from app.services.documents import create_document
from app.services.insights import document_gaps
from app.services.llm import LLMError, get_llm
from app.services.permissions import hub_collection_ids, require_document, require_role

router = APIRouter(prefix="/api/workspaces/{workspace_id}/assistant", tags=["assistant"])
log = logging.getLogger("modai.assistant")


def _sse(obj: dict) -> str:
    return f"data: {json.dumps(obj, default=str)}\n\n"


def _stream(gen: Iterator[str]) -> StreamingResponse:
    # no-transform: a proxy that compresses would hold the words back and deliver them all at once.
    return StreamingResponse(gen, media_type="text/event-stream", headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})


def _title_from_markdown(md: str, fallback: str) -> tuple[str, str]:
    lines = md.lstrip().splitlines()
    for i, line in enumerate(lines[:3]):
        if line.startswith("# "):
            return line[2:].strip()[:500], "\n".join(lines[:i] + lines[i + 1 :]).strip()
    return fallback[:500], md


# ---------------------------------------------------------------- conversations


class ConversationIn(BaseModel):
    title: str | None = Field(default=None, max_length=300)


def _conversation(db: Session, member: Membership, cid: uuid.UUID) -> Conversation:
    c = db.get(Conversation, cid)
    # Conversations are private to the user who created them.
    if not c or c.workspace_id != member.workspace_id or c.user_id != member.user_id:
        raise NotFound("Conversation not found.")
    return c


def _conv(c: Conversation) -> dict:
    return {"id": str(c.id), "title": c.title, "created_at": c.created_at.isoformat(), "updated_at": c.updated_at.isoformat()}


def _msg(m: Message) -> dict:
    return {
        "id": str(m.id), "role": m.role, "content": m.content, "citations": m.citations or [], "provider": m.provider,
        "agent": m.agent, "created_at": m.created_at.isoformat(),
    }


@router.get("/agents")
def list_agents(member: Membership = Depends(workspace_member)):
    default = "course_tutor" if member.workspace.kind == "course" else "research" if member.workspace.kind == "research" else "brain"
    return [
        {"key": a.key, "name": a.name, "description": a.description, "scope": a.scope, "default": a.key == default}
        for a in agent_registry.available(member.user)
    ]


@router.get("/where")
def where_answers_go(member: Membership = Depends(workspace_member)):
    """Who writes the answers, and which outside services see any of the text. Shown under the question box."""
    s, llm = get_settings(), get_llm()
    outside = []
    if llm.name == "anthropic":
        outside.append("Claude")
    elif llm.name == "modai" and not ai_connection.is_private(llm.base_url):
        outside.append(urlsplit(llm.base_url).hostname)
    if s.embedding_provider != "hash" and s.embedding_base_url and not ai_connection.is_private(s.embedding_base_url):
        outside.append(urlsplit(s.embedding_base_url).hostname)
    return {"model": llm.generative, "outside": sorted(set(outside)), "hosted": "Vercel" if ON_VERCEL else None}


@router.get("/conversations")
def list_conversations(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Conversation).where(Conversation.workspace_id == member.workspace_id, Conversation.user_id == member.user_id)
        .order_by(Conversation.updated_at.desc()).limit(100)
    ).all()
    return [_conv(c) for c in rows]


@router.post("/conversations", status_code=201)
def create_conversation(body: ConversationIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    c = Conversation(workspace_id=member.workspace_id, user_id=member.user_id, title=body.title or "New conversation")
    db.add(c)
    db.commit()
    return _conv(c)


@router.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    c = _conversation(db, member, conversation_id)
    msgs = db.scalars(select(Message).where(Message.conversation_id == c.id).order_by(Message.created_at)).all()
    return {**_conv(c), "messages": [_msg(m) for m in msgs]}


@router.delete("/conversations/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    db.delete(_conversation(db, member, conversation_id))
    db.commit()


class Scope(BaseModel):
    document_ids: list[uuid.UUID] = []
    collection_ids: list[uuid.UUID] = []
    source_ids: list[uuid.UUID] = []


class MessageIn(BaseModel):
    content: str = Field(min_length=1, max_length=20000)
    scope: Scope = Scope()
    agent: str | None = Field(default=None, max_length=50)


@router.post("/conversations/{conversation_id}/messages")
def send_message(
    conversation_id: uuid.UUID, body: MessageIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db),
):
    conv = _conversation(db, member, conversation_id)
    agent = agent_registry.resolve(member.user, body.agent)
    if not agent:
        raise NotFound("That assistant isn't available to you.")
    for did in body.scope.document_ids:
        require_document(db, did, member)
    past = list(db.scalars(select(Message).where(Message.conversation_id == conv.id).order_by(Message.created_at)).all())
    history = [{"role": m.role, "content": m.content} for m in past]
    last = past[-1] if past and past[-1].role == "assistant" else None
    # Platform health questions never turn into files.
    making = makers.intent(body.content, last) if agent.scope != "none" else None
    # Retrieval query uses the recent user turns so follow-ups ("what about X?") keep context.
    recent_user = [h["content"] for h in history if h["role"] == "user"][-2:]
    query = " ".join([*recent_user, body.content])[-2000:]
    hits: list[retrieval.Hit] = []
    live_context = ""
    scope = {"document_ids": body.scope.document_ids or None, "collection_ids": body.scope.collection_ids or None, "source_ids": body.scope.source_ids or None}
    if agent.scope == "none":
        live_context = agent_registry.ops_snapshot(db)
    elif agent.scope == "company" and making != "invoice":
        hits = brain.search_all(db, member.user, member.workspace_id, query, brain.memberships(db, member.user_id), **scope)
    else:
        # Prices for an invoice only ever come from this workspace and the Hub.
        hub_ids = hub_collection_ids(db, member.user) if "hub" in agent.scope or agent.scope == "company" else None
        hits = retrieval.search(
            db, None if agent.scope == "hub" else member.workspace_id, member.user_id, query, k=8,
            hub_collection_ids=hub_ids, **scope,
        )
    db.add(Message(conversation_id=conv.id, role="user", content=body.content, agent=agent.key))
    if platform.get("audit_ai_queries", db):
        # That a question was asked and what it drew on; never the question or the answer.
        audit.record(db, "ai.query", actor=member.user, target_type="conversation", target_id=conv.id, workspace_id=member.workspace_id,
                     request=request, details={"agent": agent.key, "sources": [h.source_id for h in hits], "hub_sources": sum(h.hub for h in hits)})
    if conv.title == "New conversation":
        conv.title = body.content.strip().splitlines()[0][:80]
    conv.updated_at = datetime.now(timezone.utc)
    db.commit()
    conv_id, conv_title, ws_id, ws_name, agent_key = conv.id, conv.title, member.workspace_id, member.workspace.name, agent.key
    citations = [h.citation(i) for i, h in enumerate(hits, 1)]
    # Only the company brain may borrow the profile of another workspace; the others stay inside this one.
    llm = business.inform(get_llm(), business.background(db, member.workspace_id, member.user_id if agent.scope == "company" else None)) if agent.scope != "none" else get_llm()
    member_id, user_id, reply_id = member.id, member.user_id, uuid.uuid4()
    earlier = "".join(f"Earlier question: {q[:500]}\n" for q in recent_user)

    def finish(content: str, cites: list[dict], provider: str) -> str:
        best = max((h.similarity for h in hits), default=None)
        with SessionLocal() as s:
            s.add(Message(id=reply_id, conversation_id=conv_id, role="assistant", content=content, citations=cites, retrieval_score=best,
                          provider=provider, agent=agent_key))
            s.commit()
        return _sse({"type": "done", "message_id": str(reply_id)})

    def make() -> tuple[str, str, list[retrieval.Hit]] | None:
        """Make the invoice or find the file asked for. None: answer normally (or write something new)."""
        with SessionLocal() as s:
            m = s.get(Membership, member_id)
            try:
                if making == "invoice":
                    text, mark, used, inv = makers.make_invoice(s, m, llm, body.content, past, hits)
                    if inv:
                        audit.record(s, "invoice.created", actor=m.user, target_type="invoice", target_id=inv.id, workspace_id=m.workspace_id, details={"by": "assistant"})
                    s.commit()
                    return text, mark, used
                if making == "invoice_change":
                    if changed := makers.change_invoice(s, m, llm, body.content, last):
                        audit.record(s, "invoice.updated", actor=m.user, target_type="invoice", target_id=changed[2].id, workspace_id=m.workspace_id,
                                     details={"by": "assistant", "status": changed[2].status})
                        s.commit()
                        return changed[0], changed[1], []
                    return None
                if last and makers.refers_back(body.content):
                    if inv := makers.last_invoice(s, m, last):
                        return f"Here it is.\n\n[{inv.number}.pdf](/api/workspaces/{m.workspace_id}/invoices/{inv.id}/pdf)", makers.MADE, []
                    return f"Here is my last answer as a PDF.\n\n{makers.message_pdf_link(m.workspace_id, last.id, conv_title)}", "pdf", []
                if doc := makers.named_document(s, m, body.content):
                    # "Export X as a PDF" wants the document; "a PDF summary of X" wants something new.
                    if not re.search(r"\b(?:summar\w*|report|compar\w*|about|letter|proposal|review|analy\w*)\b", body.content.lower().replace(doc.title.lower(), "")):
                        return (f"Here is **{doc.title}** as a PDF.\n\n[{pdf.filename(doc.title)}](/api/workspaces/{m.workspace_id}/documents/{doc.id}/pdf)", "pdf", [])
            except AppError as exc:
                s.rollback()
                return exc.message, makers.MADE if making == "invoice_change" else llm.name, []
            except DBAPIError as exc:
                s.rollback()
                if getattr(exc.orig, "sqlstate", None) != "42P01":  # undefined table
                    raise
                log.error("invoice tables are missing: run the migrations")
                return "Invoices need a database update that hasn't been run yet. Ask your administrator to run the latest migration.", llm.name, []
        return None

    def gen() -> Iterator[str]:
        nonlocal hits, citations
        made, figures = None, ""
        if making:
            yield _sse({"type": "sources", "citations": [], "provider": llm.name, "agent": agent_key})
            try:
                made = make()
            except Exception:  # noqa: BLE001 - the stream has started, so say so instead of breaking it
                log.exception("could not make %s", making)
                made = ("Something went wrong while making that, and nothing was saved. Please try again.", llm.name, [])
        if made:
            text, mark, used = made
            cites = [h.citation(i) for i, h in enumerate(used, 1)]
            if cites:
                yield _sse({"type": "sources", "citations": cites, "provider": llm.name, "agent": agent_key})
            yield _sse({"type": "delta", "text": text})
            yield finish(text, cites, mark)
            return
        if agent.scope == "company" and making != "invoice":
            found = brain.Findings()
            for step in brain.investigate(llm, user_id, ws_id, body.content, hits, found, context=earlier, scope=scope):
                yield _sse({"type": "step", **step})
            known = {h.source_id for h in hits}
            hits, figures = found.hits, found.figures
            citations = [h.citation(i) for i, h in enumerate(hits, 1)]
            later = [h.source_id for h in hits if h.source_id not in known]
            if later:
                with SessionLocal() as s:
                    if platform.get("audit_ai_queries", s):
                        audit.record(s, "ai.query", actor=s.get(User, user_id), target_type="conversation", target_id=conv_id, workspace_id=ws_id,
                                     details={"agent": agent_key, "sources": later, "follow_up": True})
                        s.commit()
        yield _sse({"type": "sources", "citations": citations, "provider": llm.name, "agent": agent_key})
        parts: list[str] = []
        if making == "pdf":
            request_text = makers.topic(body.content)
            writer = ai_ops.draft(llm, request_text, hits) if llm.generative else ai_ops.report(llm, request_text, hits)
        else:
            writer = None
        try:
            for text in writer or ai_ops.answer(llm, body.content, history, hits, workspace_hint=f"Workspace “{ws_name}”. Today is {datetime.now(timezone.utc):%d %B %Y}.",
                                      agent_prompt=agent.prompt, live_context=live_context, figures=figures):
                parts.append(text)
                yield _sse({"type": "delta", "text": text})
        except LLMError as exc:
            parts.append(f"\n\n_{exc}_")
            yield _sse({"type": "error", "message": str(exc)})
            writer = None
        content = "".join(parts).strip() or "_No response._"
        if writer:
            link = "\n\n" + makers.message_pdf_link(ws_id, reply_id, _title_from_markdown(makers.body_only(content), conv_title)[0])
            content += link
            yield _sse({"type": "delta", "text": link})
        yield finish(content, citations, "pdf" if writer else llm.name)

    return _stream(gen())


@router.post("/messages/{message_id}/save", status_code=201)
def save_message_as_document(message_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    m = db.get(Message, message_id)
    if not m or m.role != "assistant":
        raise NotFound("Message not found.")
    conv = _conversation(db, member, m.conversation_id)
    body = m.content
    if m.citations:
        body += "\n\n## Sources\n\n" + "\n".join(f"{c['n']}. {c['title']}" + (f" (p. {c['page']})" if c.get("page") else "") for c in m.citations)
    title, body = _title_from_markdown(body, conv.title)
    doc = create_document(db, member, title=title, content_md=body)
    return {"id": str(doc.id), "title": doc.title}


@router.get("/messages/{message_id}/pdf")
def message_pdf(message_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    m = db.get(Message, message_id)
    if not m or m.role != "assistant":
        raise NotFound("Message not found.")
    conv = _conversation(db, member, m.conversation_id)
    title, body = _title_from_markdown(makers.body_only(m.content), conv.title)
    if m.citations:
        body += "\n\n## Sources\n\n" + "\n".join(f"{c['n']}. {c['title']}" + (f" (p. {c['page']})" if c.get("page") else "") for c in m.citations)
    try:
        data = pdf.from_markdown(title, body, f"{member.workspace.name} · {m.created_at:%d %B %Y}")
    except pdf.PDFError as exc:
        raise AppError(str(exc)) from exc
    return Response(data, media_type="application/pdf", headers=pdf.headers(title))


# ---------------------------------------------------------------- actions


class ActionIn(BaseModel):
    action: Literal["summarize", "compare", "extract", "report", "draft", "write", "gaps"]
    document_ids: list[uuid.UUID] = []
    collection_ids: list[uuid.UUID] = []
    text: str = Field(default="", max_length=200_000)
    instruction: str = Field(default="", max_length=5000)
    write_action: str = "improve"
    fields: list[str] = []
    style: str = "concise"
    save_as_document: bool = False


@router.post("/actions")
def run_action(body: ActionIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    docs = [require_document(db, d, member) for d in body.document_ids]
    llm = business.inform(get_llm(), business.background(db, member.workspace_id))
    hits: list[retrieval.Hit] = []
    a = body.action

    if a == "summarize":
        if not docs and not body.text:
            raise AppError("Choose a document or provide text to summarize.")
        if docs:
            gen_text = _chain(
                [(f"## {d.title}\n\n" if len(docs) > 1 else "", ai_ops.summarize(llm, d.title, d.content_text, body.style)) for d in docs]
            )
        else:
            gen_text = ai_ops.summarize(llm, "Selection", body.text, body.style)
        default_title = f"Summary: {docs[0].title}" if docs else "Summary"
    elif a == "compare":
        gen_text = ai_ops.compare(llm, [(d.title, d.content_text) for d in docs], body.instruction)
        default_title = "Comparison"
    elif a == "extract":
        if not body.fields:
            raise AppError("List the fields to extract.")
        sources = [(d.title, d.content_text) for d in docs] or [("Text", body.text)]

        def _ex():
            for title, text in sources:
                yield f"### {title}\n\n{ai_ops.format_extraction(ai_ops.extract_fields(llm, text, body.fields))}\n\n"

        gen_text = _ex()
        default_title = "Extracted information"
    elif a == "report":
        if not body.instruction.strip():
            raise AppError("Describe the report topic.")
        hits = retrieval.search(db, member.workspace_id, member.user_id, body.instruction, k=10,
                                document_ids=body.document_ids or None, collection_ids=body.collection_ids or None,
                                hub_collection_ids=None if body.document_ids else hub_collection_ids(db, member.user))
        gen_text = ai_ops.report(llm, body.instruction, hits)
        default_title = body.instruction[:120]
    elif a == "draft":
        if not body.instruction.strip():
            raise AppError("Describe what to write.")
        hits = retrieval.search(db, member.workspace_id, member.user_id, body.instruction, k=6,
                                document_ids=body.document_ids or None, collection_ids=body.collection_ids or None,
                                hub_collection_ids=None if body.document_ids else hub_collection_ids(db, member.user))
        gen_text = ai_ops.draft(llm, body.instruction, hits)
        default_title = body.instruction[:120]
    elif a == "write":
        context = docs[0].content_md if docs else ""
        gen_text = ai_ops.write_assist(llm, body.write_action, body.text, body.instruction, context)
        default_title = "Draft"
    else:  # gaps
        if not docs:
            raise AppError("Choose a document.")
        found = document_gaps(docs[0].content_md)
        gen_text = iter(["\n".join(f"- {g}" for g in found) or "No obvious gaps found."])
        default_title = "Gaps"

    citations = [h.citation(i) for i, h in enumerate(hits, 1)]
    save = body.save_as_document and member.role != "viewer"
    ws_id, user_id = member.workspace_id, member.user_id

    def gen() -> Iterator[str]:
        yield _sse({"type": "sources", "citations": citations, "provider": llm.name})
        parts: list[str] = []
        try:
            for text in gen_text:
                parts.append(text)
                yield _sse({"type": "delta", "text": text})
        except LLMError as exc:
            yield _sse({"type": "error", "message": str(exc)})
            yield _sse({"type": "done"})
            return
        if save and parts:
            with SessionLocal() as s:
                m = s.scalar(select(Membership).where(Membership.workspace_id == ws_id, Membership.user_id == user_id))
                title, md = _title_from_markdown("".join(parts), default_title)
                if citations:
                    md += "\n\n## Sources\n\n" + "\n".join(f"{c['n']}. {c['title']}" for c in citations)
                doc = create_document(s, m, title=title, content_md=md)
                yield _sse({"type": "document", "id": str(doc.id), "title": doc.title})
        yield _sse({"type": "done"})

    return _stream(gen())


def _chain(parts):
    for prefix, it in parts:
        if prefix:
            yield prefix
        yield from it
        yield "\n\n"
