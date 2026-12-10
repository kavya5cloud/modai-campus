"""MODAI assistant: workspace-aware chat and document actions, streamed as Server-Sent Events.

Event stream (one JSON object per `data:` line):
  {"type": "sources", "citations": [...]}   retrieved, access-checked passages, numbered [n]
  {"type": "delta", "text": "..."}          incremental answer text
  {"type": "document", "id": "..."}         a document created from the result
  {"type": "error", "message": "..."}
  {"type": "done", "message_id": "..."}
"""

import json
import logging
import uuid
from collections.abc import Iterator
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import SessionLocal, get_db
from app.core.errors import AppError, NotFound
from app.deps import workspace_member
from app.models import Conversation, Membership, Message
from app.services import agents as agent_registry
from app.services import ai_ops, audit, platform, retrieval
from app.services.documents import create_document
from app.services.insights import document_gaps
from app.services.llm import LLMError, get_llm
from app.services.permissions import hub_collection_ids, require_document, require_role

router = APIRouter(prefix="/api/workspaces/{workspace_id}/assistant", tags=["assistant"])
log = logging.getLogger("modai.assistant")


def _sse(obj: dict) -> str:
    return f"data: {json.dumps(obj, default=str)}\n\n"


def _stream(gen: Iterator[str]) -> StreamingResponse:
    return StreamingResponse(gen, media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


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
    default = "course_tutor" if member.workspace.kind == "course" else "research" if member.workspace.kind == "research" else "workspace"
    return [
        {"key": a.key, "name": a.name, "description": a.description, "scope": a.scope, "default": a.key == default}
        for a in agent_registry.available(member.user)
    ]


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
    history = [
        {"role": m.role, "content": m.content}
        for m in db.scalars(select(Message).where(Message.conversation_id == conv.id).order_by(Message.created_at)).all()
    ]
    # Retrieval query uses the recent user turns so follow-ups ("what about X?") keep context.
    recent_user = [h["content"] for h in history if h["role"] == "user"][-2:]
    query = " ".join([*recent_user, body.content])[-2000:]
    hits: list[retrieval.Hit] = []
    live_context = ""
    if agent.scope == "none":
        live_context = agent_registry.ops_snapshot(db)
    else:
        hub_ids = hub_collection_ids(db, member.user) if "hub" in agent.scope else None
        hits = retrieval.search(
            db, None if agent.scope == "hub" else member.workspace_id, member.user_id, query, k=8,
            document_ids=body.scope.document_ids or None, collection_ids=body.scope.collection_ids or None,
            source_ids=body.scope.source_ids or None, hub_collection_ids=hub_ids,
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
    conv_id, ws_name, agent_key = conv.id, member.workspace.name, agent.key
    citations = [h.citation(i) for i, h in enumerate(hits, 1)]
    best = max((h.similarity for h in hits), default=None)
    llm = get_llm()

    def gen() -> Iterator[str]:
        yield _sse({"type": "sources", "citations": citations, "provider": llm.name, "agent": agent_key})
        parts: list[str] = []
        try:
            for text in ai_ops.answer(llm, body.content, history, hits, workspace_hint=f"Workspace “{ws_name}”.",
                                      agent_prompt=agent.prompt, live_context=live_context):
                parts.append(text)
                yield _sse({"type": "delta", "text": text})
        except LLMError as exc:
            parts.append(f"\n\n_{exc}_")
            yield _sse({"type": "error", "message": str(exc)})
        content = "".join(parts).strip() or "_No response._"
        with SessionLocal() as s:
            m = Message(conversation_id=conv_id, role="assistant", content=content, citations=citations, retrieval_score=best,
                        provider=llm.name, agent=agent_key)
            s.add(m)
            s.commit()
            yield _sse({"type": "done", "message_id": str(m.id)})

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
    llm = get_llm()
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
