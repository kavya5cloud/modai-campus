"""Database models. Every workspace-owned row carries workspace_id so queries can be isolated."""

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.config import get_settings
from app.core.db import Base

EMBED_DIM = get_settings().embedding_dim
JSONType = JSON().with_variant(JSONB(), "postgresql")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def fk(target: str, *, nullable: bool = False, ondelete: str = "CASCADE", index: bool = True):
    return mapped_column(
        UUID(as_uuid=True), ForeignKey(target, ondelete=ondelete), nullable=nullable, index=index
    )


def ts(**kw) -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, **kw)


# ---------------------------------------------------------------- identity


# Campus roles come from SSO groups (or an administrator). They decide which Knowledge Hub content a
# person sees and which workspace types they may create. They never grant access to workspace content.
CAMPUS_ROLES = ("student", "faculty", "researcher", "staff")
# Platform roles: it_admin runs the system (users, models, settings) but has no implicit access to
# anyone's documents; auditor can read the audit log.
ADMIN_ROLES = ("none", "it_admin", "auditor")


class OrgUnit(Base):
    """A faculty, department, office or institute. Nested through parent_id."""

    __tablename__ = "org_units"
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    code: Mapped[str | None] = mapped_column(String(50), unique=True)
    parent_id: Mapped[uuid.UUID | None] = fk("org_units.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = uuid_pk()
    email: Mapped[str] = mapped_column(String(320), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # Null for accounts that only sign in through campus SSO.
    password_hash: Mapped[str | None] = mapped_column(String(300))
    campus_role: Mapped[str] = mapped_column(String(20), default="student", nullable=False)
    admin_role: Mapped[str] = mapped_column(String(20), default="none", nullable=False)
    org_unit_id: Mapped[uuid.UUID | None] = fk("org_units.id", nullable=True, ondelete="SET NULL")
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)  # active | disabled
    auth_provider: Mapped[str] = mapped_column(String(20), default="local", nullable=False)  # local | oidc
    external_id: Mapped[str | None] = mapped_column(String(300), unique=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = ts()
    org_unit: Mapped[OrgUnit | None] = relationship()


class AuthSession(Base):
    __tablename__ = "auth_sessions"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    created_at: Mapped[datetime] = ts()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    user_agent: Mapped[str | None] = mapped_column(String(400))
    user: Mapped[User] = relationship()


class ApiToken(Base):
    """A personal access token for AI agents and scripts (MCP). Acts as its owner, within its scope.

    Only a SHA-256 hash is stored; the token is shown once when created. Every token expires.
    """

    __tablename__ = "api_tokens"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = fk("users.id")
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    prefix: Mapped[str] = mapped_column(String(16), nullable=False)  # shown in lists, e.g. "modai_Ab12"
    scope: Mapped[str] = mapped_column(String(10), nullable=False, default="read")  # read | write
    # Limit the token to one workspace; null means every workspace its owner belongs to.
    workspace_id: Mapped[uuid.UUID | None] = fk("workspaces.id", nullable=True)
    created_at: Mapped[datetime] = ts()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    user: Mapped[User] = relationship()


# ---------------------------------------------------------------- workspaces

ROLES = ("viewer", "editor", "admin", "owner")


class Workspace(Base):
    __tablename__ = "workspaces"
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # personal | team | course | department | research
    kind: Mapped[str] = mapped_column(String(20), default="team", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    org_unit_id: Mapped[uuid.UUID | None] = fk("org_units.id", nullable=True, ondelete="SET NULL")
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("workspace_id", "user_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="editor")
    created_at: Mapped[datetime] = ts()
    user: Mapped[User] = relationship()
    workspace: Mapped[Workspace] = relationship()


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    color: Mapped[str] = mapped_column(String(20), default="slate", nullable=False)
    archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()
    updated_at: Mapped[datetime] = ts(onupdate=utcnow)


class Folder(Base):
    __tablename__ = "folders"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    project_id: Mapped[uuid.UUID | None] = fk("projects.id", nullable=True)
    parent_id: Mapped[uuid.UUID | None] = fk("folders.id", nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[datetime] = ts()


# ---------------------------------------------------------------- documents


class Document(Base):
    __tablename__ = "documents"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    project_id: Mapped[uuid.UUID | None] = fk("projects.id", nullable=True, ondelete="SET NULL")
    folder_id: Mapped[uuid.UUID | None] = fk("folders.id", nullable=True, ondelete="SET NULL")
    title: Mapped[str] = mapped_column(String(500), nullable=False, default="Untitled")
    icon: Mapped[str | None] = mapped_column(String(16))
    # Editor-native JSON (TipTap/ProseMirror) plus derived markdown and plain text.
    content_json: Mapped[dict | None] = mapped_column(JSONType)
    content_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    content_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # workspace: every member can view; private: creator + explicit shares only.
    visibility: Mapped[str] = mapped_column(String(20), default="workspace", nullable=False)
    is_template: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    updated_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()
    updated_at: Mapped[datetime] = ts()
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    indexed_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Trusted knowledge: who answers for this page, who last checked it was right, and how often it
    # needs checking again. Status (verified, changed, review due) is derived in services/trust.py.
    owner_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verified_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL", index=False)
    verified_version: Mapped[int | None] = mapped_column(Integer)
    review_interval_days: Mapped[int | None] = mapped_column(Integer)


class DocumentVersion(Base):
    __tablename__ = "document_versions"
    __table_args__ = (UniqueConstraint("document_id", "version"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    document_id: Mapped[uuid.UUID] = fk("documents.id")
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    content_json: Mapped[dict | None] = mapped_column(JSONType)
    content_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    label: Mapped[str | None] = mapped_column(String(200))
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()


class DocumentShare(Base):
    __tablename__ = "document_shares"
    __table_args__ = (UniqueConstraint("document_id", "user_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    document_id: Mapped[uuid.UUID] = fk("documents.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    permission: Mapped[str] = mapped_column(String(20), nullable=False)  # view | comment | edit
    created_at: Mapped[datetime] = ts()
    user: Mapped[User] = relationship()


class Comment(Base):
    __tablename__ = "comments"
    id: Mapped[uuid.UUID] = uuid_pk()
    document_id: Mapped[uuid.UUID] = fk("documents.id")
    parent_id: Mapped[uuid.UUID | None] = fk("comments.id", nullable=True)
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    body: Mapped[str] = mapped_column(Text, nullable=False)
    anchor_text: Mapped[str | None] = mapped_column(Text)
    resolved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = ts()
    user: Mapped[User | None] = relationship()


# ---------------------------------------------------------------- knowledge


class Collection(Base):
    __tablename__ = "collections"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()
    # Knowledge Hub: a published collection is readable by everyone its audience matches,
    # without workspace membership. audience = {"roles": [...], "org_units": [...]}; empty lists = everyone.
    published: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    audience: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")


class Source(Base):
    """An indexable unit of knowledge: an uploaded file or an editor document."""

    __tablename__ = "sources"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    collection_id: Mapped[uuid.UUID | None] = fk("collections.id", nullable=True, ondelete="SET NULL")
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("documents.id", ondelete="CASCADE"), unique=True, nullable=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # file | document
    # Uploaded files only (documents follow their own visibility): workspace | private (uploader only).
    visibility: Mapped[str] = mapped_column(String(20), default="workspace", nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    filename: Mapped[str | None] = mapped_column(String(500))
    mime_type: Mapped[str | None] = mapped_column(String(200))
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    storage_key: Mapped[str | None] = mapped_column(String(500))
    sha256: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    error: Mapped[str | None] = mapped_column(Text)
    page_count: Mapped[int | None] = mapped_column(Integer)
    char_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    summary: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()
    indexed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Chunk(Base):
    __tablename__ = "chunks"
    __table_args__ = (
        Index(
            "ix_chunks_embedding_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_with={"m": 16, "ef_construction": 64},
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    source_id: Mapped[uuid.UUID] = fk("sources.id")
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    heading: Mapped[str | None] = mapped_column(String(500))
    page: Mapped[int | None] = mapped_column(Integer)
    embedding = mapped_column(Vector(EMBED_DIM), nullable=False)


# ---------------------------------------------------------------- activity


class Activity(Base):
    __tablename__ = "activities"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    actor_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    verb: Mapped[str] = mapped_column(String(50), nullable=False)
    object_type: Mapped[str] = mapped_column(String(50), nullable=False)
    object_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    summary: Mapped[str] = mapped_column(String(500), nullable=False)
    created_at: Mapped[datetime] = ts(index=True)
    actor: Mapped[User | None] = relationship()


# ---------------------------------------------------------------- assistant


class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    title: Mapped[str] = mapped_column(String(300), default="New conversation", nullable=False)
    created_at: Mapped[datetime] = ts()
    updated_at: Mapped[datetime] = ts()


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[uuid.UUID] = uuid_pk()
    conversation_id: Mapped[uuid.UUID] = fk("conversations.id")
    role: Mapped[str] = mapped_column(String(20), nullable=False)  # user | assistant
    content: Mapped[str] = mapped_column(Text, nullable=False)
    citations: Mapped[list | None] = mapped_column(JSONType)
    retrieval_score: Mapped[float | None] = mapped_column(Float)
    provider: Mapped[str | None] = mapped_column(String(50))
    agent: Mapped[str | None] = mapped_column(String(50))
    created_at: Mapped[datetime] = ts()


class FileBlob(Base):
    """An uploaded file, when STORAGE_BACKEND is "database"."""

    __tablename__ = "file_blobs"
    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = ts()


class Invite(Base):
    __tablename__ = "invites"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    uses: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_by: Mapped[uuid.UUID] = fk("users.id")
    created_at: Mapped[datetime] = ts()


# ---------------------------------------------------------------- invoices


class BillingProfile(Base):
    """What a workspace prints on its invoices, and its running invoice number."""

    __tablename__ = "billing_profiles"
    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    data: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    next_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class BusinessProfile(Base):
    """What the business told modAI about itself, and its logo. The assistant reads it as background."""

    __tablename__ = "business_profiles"
    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    data: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(10), default="started", nullable=False)  # started | skipped | done
    logo: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)  # PNG, re-encoded here
    logo_version: Mapped[str | None] = mapped_column(String(16))
    # The "About" page written from the answers, and what it said, so a page someone has edited is never overwritten.
    page_id: Mapped[uuid.UUID | None] = fk("documents.id", nullable=True, ondelete="SET NULL", index=False)
    page_hash: Mapped[str | None] = mapped_column(String(64))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class Invoice(Base):
    """`data` is the whole invoice; the other columns repeat what lists filter and sort on."""

    __tablename__ = "invoices"
    __table_args__ = (UniqueConstraint("workspace_id", "number"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    number: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(10), default="draft", nullable=False)  # draft | sent | paid | void
    customer_name: Mapped[str] = mapped_column(String(200), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    total: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)
    issue_date: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    data: Mapped[dict] = mapped_column(JSONType, nullable=False)
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


# ---------------------------------------------------------------- workflows


class Workflow(Base):
    __tablename__ = "workflows"
    id: Mapped[uuid.UUID] = uuid_pk()
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    inputs: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    steps: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    builtin_key: Mapped[str | None] = mapped_column(String(50))
    created_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = ts()
    updated_at: Mapped[datetime] = ts()


class WorkflowRun(Base):
    __tablename__ = "workflow_runs"
    id: Mapped[uuid.UUID] = uuid_pk()
    workflow_id: Mapped[uuid.UUID] = fk("workflows.id")
    workspace_id: Mapped[uuid.UUID] = fk("workspaces.id")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    status: Mapped[str] = mapped_column(String(20), default="queued", nullable=False)
    inputs: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)
    step_results: Mapped[list] = mapped_column(JSONType, default=list, nullable=False)
    output: Mapped[str | None] = mapped_column(Text)
    output_document_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = ts()
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------------------------------------------------------------- platform


class AuditEvent(Base):
    """Append-only security log. A database trigger rejects UPDATE, and DELETE outside the retention job."""

    __tablename__ = "audit_events"
    id: Mapped[uuid.UUID] = uuid_pk()
    created_at: Mapped[datetime] = ts(index=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    actor_email: Mapped[str | None] = mapped_column(String(320))
    action: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    target_type: Mapped[str | None] = mapped_column(String(50))
    target_id: Mapped[str | None] = mapped_column(String(100))
    workspace_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    ip: Mapped[str | None] = mapped_column(String(64))
    outcome: Mapped[str] = mapped_column(String(20), default="success", nullable=False)  # success | denied | failure
    details: Mapped[dict] = mapped_column(JSONType, default=dict, nullable=False)


class PlatformSetting(Base):
    """Operator-controlled settings, edited in the admin console."""

    __tablename__ = "platform_settings"
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[dict | list | str | int | bool | None] = mapped_column(JSONType)
    updated_at: Mapped[datetime] = ts(onupdate=utcnow)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class InferenceLog(Base):
    """One row per model call, for the admin console's latency and volume figures. No prompt text."""

    __tablename__ = "inference_logs"
    id: Mapped[uuid.UUID] = uuid_pk()
    created_at: Mapped[datetime] = ts(index=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # chat | embed
    model: Mapped[str] = mapped_column(String(200), nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    first_token_ms: Mapped[int | None] = mapped_column(Integer)
    input_chars: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    output_chars: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
