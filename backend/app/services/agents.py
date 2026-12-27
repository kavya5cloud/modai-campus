"""Campus agents: one assistant, several jobs. Each agent is a prompt plus a retrieval scope plus who may use it.

Scopes decide what the agent can read, enforced in retrieval, not in the prompt:
  company        every workspace the user belongs to, and the Hub, worked through in steps (services/brain.py)
  workspace+hub  this workspace (with every document/file permission) and Hub collections published to the user
  hub            only Hub collections published to the user (nothing from the workspace)
  workspace      only this workspace; never the Hub (keeps research answers grounded in the project's own material)
  none           no documents; the agent gets a live platform health snapshot instead (IT admins only)
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import InferenceLog, Source, User, Workspace


@dataclass(frozen=True)
class Agent:
    key: str
    name: str
    description: str
    scope: str
    prompt: str
    campus_roles: tuple[str, ...] | None = None  # None: everyone
    it_admin_only: bool = False


AGENTS: dict[str, Agent] = {a.key: a for a in (
    Agent(
        "brain", "Company brain",
        "Works through your question across every workspace you belong to, your invoices and the Knowledge Hub.",
        "company",
        "You are the company's brain: you connect what is written in different places. Lead with the answer or the "
        "decision, then the evidence. Combine sources from different workspaces when they bear on the same question. "
        "When sources disagree, say so, give both, and say which is verified or newer. Separate what the sources say "
        "from what you infer. If part of the question isn't covered, name that part in one line. When it helps, end "
        "with the single most useful next step. Never do arithmetic on money yourself: use the live figures as given.",
    ),
    Agent(
        "workspace", "Workspace assistant",
        "Answers from this workspace and from Knowledge Hub collections shared with you.",
        "workspace+hub",
        "",
    ),
    Agent(
        "campus_guide", "Campus guide",
        "Policies, procedures, handbooks and services, from the Knowledge Hub only.",
        "hub",
        "You are the campus guide. Answer questions about the institution's policies, procedures, services, "
        "deadlines and handbooks using only the published sources given. If the sources don't cover it, say so "
        "and suggest which office would know, without guessing dates, fees or rules.",
    ),
    Agent(
        "course_tutor", "Course tutor",
        "Explains course material step by step and checks understanding.",
        "workspace+hub",
        "You are a patient course tutor. Explain concepts from the course material clearly, build from what the "
        "student already knows, and check understanding with a short question at the end. For anything that looks "
        "like a graded assignment or exam question, guide the student's reasoning with hints and worked examples of "
        "similar problems instead of giving the final answer to submit.",
    ),
    Agent(
        "research", "Research assistant",
        "Literature and evidence work over this workspace only; never mixes in outside material.",
        "workspace",
        "You are a careful research assistant. Separate what the sources state from your inferences, quote "
        "precisely, note sample sizes, methods and limitations where the sources give them, point out conflicting "
        "findings, and list what evidence is missing. Do not use knowledge beyond the given sources for factual claims.",
    ),
    Agent(
        "operations", "Operations assistant",
        "For IT admins: explains platform health and suggests next steps. Reads no documents.",
        "none",
        "You are the operations assistant for the institution's self-hosted modAI platform (Docker Compose: nginx "
        "proxy, Next.js web, FastAPI backend, RQ worker, Postgres with pgvector, Redis, MinIO, Ollama). Use the live "
        "health snapshot you are given. Be concrete: name the service, the likely cause and the exact command an "
        "operator would run (for example `docker compose logs worker --tail 100`). Never claim to have run anything.",
        it_admin_only=True,
    ),
)}


def available(user: User) -> list[Agent]:
    out = []
    for a in AGENTS.values():
        if a.it_admin_only and user.admin_role != "it_admin":
            continue
        if a.campus_roles and user.campus_role not in a.campus_roles:
            continue
        out.append(a)
    return out


def resolve(user: User, key: str | None) -> Agent | None:
    key = key or "workspace"
    return next((a for a in available(user) if a.key == key), None)


def ops_snapshot(db: Session) -> str:
    """Counts and health only: no names, emails, titles or content."""
    import json

    from app.core.config import get_settings
    from app.main import ready

    since = datetime.now(timezone.utc) - timedelta(hours=24)
    lat = db.execute(
        select(
            func.count(), func.percentile_cont(0.5).within_group(InferenceLog.latency_ms),
            func.percentile_cont(0.95).within_group(InferenceLog.latency_ms), func.count().filter(InferenceLog.ok.is_(False)),
        ).where(InferenceLog.created_at >= since, InferenceLog.kind == "chat")
    ).one()
    statuses = dict(db.execute(select(Source.status, func.count()).group_by(Source.status)).all())
    try:
        health = json.loads(ready().body)
    except Exception as exc:  # noqa: BLE001
        health = {"status": "unknown", "error": type(exc).__name__}
    s = get_settings()
    return "\n".join([
        f"Snapshot time (UTC): {datetime.now(timezone.utc):%Y-%m-%d %H:%M}",
        f"Readiness: {json.dumps(health)}",
        f"Users: {db.scalar(select(func.count()).select_from(User)) or 0}; workspaces: {db.scalar(select(func.count()).select_from(Workspace)) or 0}",
        f"Indexed sources by status: {json.dumps(statuses)}",
        f"Chat calls last 24h: {lat[0]} ({lat[3]} failed), p50 {round(lat[1] or 0)} ms, p95 {round(lat[2] or 0)} ms",
        f"Embedding provider: {s.embedding_provider} {s.embedding_model or ''} (dim {s.embedding_dim}); task backend: {s.task_backend}",
    ])
