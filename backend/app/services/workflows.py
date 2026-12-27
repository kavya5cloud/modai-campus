"""Workflow engine: reusable, multi-step AI workflows executed as background runs.

A workflow is a list of steps. Each step has an id, a type and params. String params may reference
run inputs and earlier step outputs with {{inputs.name}} and {{steps.<id>.output}}. Runs execute
with the permissions of the user who started them; every document read goes through access control.
"""

import logging
import re
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import session_scope
from app.core.errors import AppError
from app.models import Document, Membership, Workflow, WorkflowRun
from app.services import ai_ops, business, retrieval
from app.services.llm import LLMError, get_llm
from app.services.permissions import require_document, visible_documents_clause

log = logging.getLogger("modai.workflows")

STEP_TYPES = ("retrieve", "recent_changes", "summarize", "compare", "extract", "report", "llm", "create_document")

BUILTINS: list[dict] = [
    {
        "key": "summarize_documents",
        "name": "Summarize documents",
        "description": "Produce an executive summary for each selected document.",
        "inputs": [{"name": "documents", "label": "Documents", "type": "documents", "required": True}],
        "steps": [{"id": "summary", "type": "summarize", "title": "Summarize", "params": {"document_ids": "{{inputs.documents}}", "style": "executive"}}],
    },
    {
        "key": "research_brief",
        "name": "Research brief",
        "description": "Research a topic across your knowledge base and save a cited brief as a new document.",
        "inputs": [
            {"name": "topic", "label": "Topic or question", "type": "text", "required": True},
            {"name": "instructions", "label": "Extra instructions", "type": "textarea", "required": False},
        ],
        "steps": [
            {"id": "sources", "type": "retrieve", "title": "Find sources", "params": {"query": "{{inputs.topic}}", "k": 10}},
            {"id": "brief", "type": "report", "title": "Write brief", "params": {"topic": "{{inputs.topic}}", "instructions": "{{inputs.instructions}}", "from": "sources"}},
            {"id": "save", "type": "create_document", "title": "Save document", "params": {"title": "Research brief: {{inputs.topic}}", "content": "{{steps.brief.output}}"}},
        ],
    },
    {
        "key": "extract_information",
        "name": "Extract information",
        "description": "Pull named fields out of documents into a structured table.",
        "inputs": [
            {"name": "documents", "label": "Documents", "type": "documents", "required": True},
            {"name": "fields", "label": "Fields (comma-separated)", "type": "text", "required": True},
        ],
        "steps": [{"id": "table", "type": "extract", "title": "Extract fields", "params": {"document_ids": "{{inputs.documents}}", "fields": "{{inputs.fields}}"}}],
    },
    {
        "key": "compare_documents",
        "name": "Compare documents",
        "description": "Find agreements, differences and gaps across documents.",
        "inputs": [
            {"name": "documents", "label": "Documents", "type": "documents", "required": True},
            {"name": "focus", "label": "Focus (optional)", "type": "text", "required": False},
        ],
        "steps": [{"id": "comparison", "type": "compare", "title": "Compare", "params": {"document_ids": "{{inputs.documents}}", "focus": "{{inputs.focus}}"}}],
    },
    {
        "key": "weekly_digest",
        "name": "Weekly digest",
        "description": "Summarize what changed in the workspace over the past week.",
        "inputs": [{"name": "days", "label": "Days to cover", "type": "text", "required": False}],
        "steps": [
            {"id": "changes", "type": "recent_changes", "title": "Collect changes", "params": {"days": "{{inputs.days}}"}},
            {"id": "digest", "type": "summarize", "title": "Write digest", "params": {"text": "{{steps.changes.output}}", "title": "Workspace changes", "style": "detailed"}},
        ],
    },
]


def install_builtins(db: Session, workspace_id: uuid.UUID) -> None:
    existing = set(db.scalars(select(Workflow.builtin_key).where(Workflow.workspace_id == workspace_id)).all())
    for b in BUILTINS:
        if b["key"] not in existing:
            db.add(Workflow(workspace_id=workspace_id, name=b["name"], description=b["description"], inputs=b["inputs"], steps=b["steps"], builtin_key=b["key"]))


def validate_steps(steps: list[dict]) -> None:
    ids = set()
    if not steps:
        raise AppError("A workflow needs at least one step.")
    for s in steps:
        if s.get("type") not in STEP_TYPES:
            raise AppError(f"Unknown step type: {s.get('type')}")
        sid = s.get("id")
        if not sid or not re.fullmatch(r"[a-zA-Z0-9_]+", sid) or sid in ids:
            raise AppError("Each step needs a unique id of letters, digits and underscores.")
        ids.add(sid)


# ---------------------------------------------------------------- execution

_REF = re.compile(r"\{\{\s*(inputs|steps)\.([a-zA-Z0-9_]+)(?:\.([a-zA-Z0-9_]+))?\s*\}\}")


class _Ctx:
    def __init__(self, db: Session, run: WorkflowRun, member: Membership):
        self.db, self.run, self.member = db, run, member
        self.inputs = run.inputs or {}
        self.outputs: dict[str, dict] = {}
        self.llm = business.inform(get_llm(), business.background(db, run.workspace_id))

    def resolve(self, value):
        if not isinstance(value, str):
            return value
        whole = _REF.fullmatch(value.strip())
        if whole:  # a single reference keeps its type (e.g. a list of ids)
            return self._lookup(*whole.groups())
        return _REF.sub(lambda m: self._stringify(self._lookup(*m.groups())), value)

    def _lookup(self, kind, name, attr):
        if kind == "inputs":
            return self.inputs.get(name)
        return (self.outputs.get(name) or {}).get(attr or "output")

    @staticmethod
    def _stringify(v) -> str:
        if v is None:
            return ""
        return ", ".join(map(str, v)) if isinstance(v, list) else str(v)

    def documents(self, ids) -> list[Document]:
        if isinstance(ids, str):
            ids = [i.strip() for i in ids.split(",") if i.strip()]
        docs = []
        for i in ids or []:
            docs.append(require_document(self.db, uuid.UUID(str(i)), self.member, "view"))
        if not docs:
            raise AppError("Select at least one document.")
        return docs


def _step(ctx: _Ctx, step: dict) -> dict:
    t = step["type"]
    p = {k: ctx.resolve(v) for k, v in (step.get("params") or {}).items()}
    llm = ctx.llm
    ws, uid = ctx.member.workspace_id, ctx.member.user_id

    if t == "retrieve":
        hits = retrieval.search(ctx.db, ws, uid, str(p.get("query") or ""), k=int(p.get("k") or 8))
        listing = "\n".join(f"[{i}] {h.title}" + (f" (p. {h.page})" if h.page else "") for i, h in enumerate(hits, 1))
        return {"output": listing or "No matching sources.", "hits": [h.__dict__ for h in hits], "citations": [h.citation(i) for i, h in enumerate(hits, 1)]}

    if t == "recent_changes":
        days = int(p.get("days") or 7)
        since = datetime.now(timezone.utc) - timedelta(days=days)
        docs = ctx.db.scalars(
            select(Document)
            .where(Document.workspace_id == ws, Document.updated_at >= since, Document.is_template.is_(False), visible_documents_clause(uid))
            .order_by(Document.updated_at.desc())
            .limit(30)
        ).all()
        text = "\n\n".join(f"## {d.title}\n{d.content_text[:3000]}" for d in docs)
        return {"output": text or f"No documents changed in the last {days} days.", "count": len(docs)}

    if t == "summarize":
        if p.get("document_ids"):
            parts = []
            for d in ctx.documents(p["document_ids"]):
                parts.append(f"## {d.title}\n\n" + "".join(ai_ops.summarize(llm, d.title, d.content_text, p.get("style") or "concise")))
            return {"output": "\n\n".join(parts)}
        return {"output": "".join(ai_ops.summarize(llm, p.get("title") or "Text", str(p.get("text") or ""), p.get("style") or "concise"))}

    if t == "compare":
        docs = ctx.documents(p.get("document_ids"))
        return {"output": "".join(ai_ops.compare(llm, [(d.title, d.content_text) for d in docs], p.get("focus") or ""))}

    if t == "extract":
        fields = p.get("fields") or []
        if isinstance(fields, str):
            fields = [f.strip() for f in fields.split(",")]
        rows, out = [], []
        for d in ctx.documents(p.get("document_ids")):
            data = ai_ops.extract_fields(llm, d.content_text, fields)
            rows.append({"document_id": str(d.id), "title": d.title, "data": data})
            out.append(f"### {d.title}\n\n{ai_ops.format_extraction(data)}")
        return {"output": "\n\n".join(out), "rows": rows}

    if t == "report":
        prev = ctx.outputs.get(p.get("from") or "") or {}
        if prev.get("hits"):
            hits = [retrieval.Hit(**h) for h in prev["hits"]]
        else:
            hits = retrieval.search(ctx.db, ws, uid, str(p.get("topic") or ""), k=10)
        text = "".join(ai_ops.report(llm, str(p.get("topic") or "Report"), hits, str(p.get("instructions") or "")))
        return {"output": text, "citations": [h.citation(i) for i, h in enumerate(hits, 1)]}

    if t == "llm":
        prompt = str(p.get("prompt") or "")
        if not llm.generative:
            return {"output": "", "skipped": "This step needs a language model; none is configured."}
        return {"output": llm.complete(ai_ops.BASE_SYSTEM, [{"role": "user", "content": prompt}])}

    if t == "create_document":
        from app.services.documents import create_document

        doc = create_document(
            ctx.db, ctx.member, title=str(p.get("title") or "Workflow output")[:500], content_md=str(p.get("content") or "")
        )
        ctx.run.output_document_id = doc.id
        return {"output": f"Created document “{doc.title}”.", "document_id": str(doc.id)}

    raise AppError(f"Unknown step type {t}")


def execute_run(run_id: str) -> None:
    with session_scope() as db:
        run = db.get(WorkflowRun, uuid.UUID(run_id))
        if not run or run.status not in ("queued",):
            return
        wf = db.get(Workflow, run.workflow_id)
        member = db.scalar(select(Membership).where(Membership.workspace_id == run.workspace_id, Membership.user_id == run.user_id))
        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        db.commit()
        if member is None:
            run.status, run.error = "failed", "The user who started this run is no longer a member."
            run.finished_at = datetime.now(timezone.utc)
            return
        ctx = _Ctx(db, run, member)
        results: list[dict] = []
        try:
            for step in wf.steps:
                started = datetime.now(timezone.utc)
                result = _step(ctx, step)
                ctx.outputs[step["id"]] = result
                results.append({
                    "id": step["id"], "type": step["type"], "title": step.get("title") or step["id"], "status": "skipped" if result.get("skipped") else "completed",
                    "output": result.get("output", ""), "note": result.get("skipped"), "citations": result.get("citations"),
                    "document_id": result.get("document_id"), "rows": result.get("rows"),
                    "duration_ms": int((datetime.now(timezone.utc) - started).total_seconds() * 1000),
                })
                run.step_results = list(results)
                db.commit()
            last = next((r["output"] for r in reversed(results) if r["type"] != "create_document" and r["output"]), "")
            run.output = last
            run.status = "succeeded"
        except (AppError, LLMError) as exc:
            run.status, run.error = "failed", getattr(exc, "message", None) or str(exc)
        except Exception as exc:  # noqa: BLE001
            log.exception("workflow run failed", extra={"run_id": run_id})
            run.status, run.error = "failed", f"Unexpected error: {type(exc).__name__}"
        run.step_results = results
        run.finished_at = datetime.now(timezone.utc)
