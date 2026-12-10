"""campus identity, knowledge hub, audit

Additive only: new tables and new columns with defaults, so existing data keeps working.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-10
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

JSONB = sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql")


def upgrade() -> None:
    op.create_table(
        "org_units",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("code", sa.String(50), unique=True),
        sa.Column("parent_id", sa.UUID(), sa.ForeignKey("org_units.id", ondelete="SET NULL", name="fk_org_units_parent")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_org_units_parent_id", "org_units", ["parent_id"])

    op.add_column("users", sa.Column("campus_role", sa.String(20), nullable=False, server_default="student"))
    op.add_column("users", sa.Column("admin_role", sa.String(20), nullable=False, server_default="none"))
    op.add_column("users", sa.Column("org_unit_id", sa.UUID(), sa.ForeignKey("org_units.id", ondelete="SET NULL", name="fk_users_org_unit")))
    op.add_column("users", sa.Column("status", sa.String(20), nullable=False, server_default="active"))
    op.add_column("users", sa.Column("auth_provider", sa.String(20), nullable=False, server_default="local"))
    op.add_column("users", sa.Column("external_id", sa.String(300)))
    op.add_column("users", sa.Column("last_login_at", sa.DateTime(timezone=True)))
    op.alter_column("users", "password_hash", existing_type=sa.String(300), nullable=True)
    op.create_index("ix_users_org_unit_id", "users", ["org_unit_id"])
    op.create_unique_constraint("uq_users_external_id", "users", ["external_id"])
    # An existing installation keeps working: its earliest account becomes the IT administrator.
    op.execute("UPDATE users SET admin_role = 'it_admin' WHERE id = (SELECT id FROM users ORDER BY created_at LIMIT 1)")

    op.add_column("workspaces", sa.Column("description", sa.Text(), nullable=False, server_default=""))
    op.add_column("workspaces", sa.Column("org_unit_id", sa.UUID(), sa.ForeignKey("org_units.id", ondelete="SET NULL", name="fk_workspaces_org_unit")))
    op.create_index("ix_workspaces_org_unit_id", "workspaces", ["org_unit_id"])

    op.add_column("collections", sa.Column("published", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("collections", sa.Column("audience", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")))
    op.add_column("collections", sa.Column("published_at", sa.DateTime(timezone=True)))
    op.add_column("collections", sa.Column("published_by", sa.UUID(), sa.ForeignKey("users.id", ondelete="SET NULL", name="fk_collections_published_by")))
    op.create_index("ix_collections_published_by", "collections", ["published_by"])
    op.create_index("ix_collections_published", "collections", ["published"], postgresql_where=sa.text("published"))

    op.add_column("sources", sa.Column("visibility", sa.String(20), nullable=False, server_default="workspace"))
    op.add_column("messages", sa.Column("agent", sa.String(50)))

    op.create_table(
        "audit_events",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("actor_id", sa.UUID()),
        sa.Column("actor_email", sa.String(320)),
        sa.Column("action", sa.String(80), nullable=False),
        sa.Column("target_type", sa.String(50)),
        sa.Column("target_id", sa.String(100)),
        sa.Column("workspace_id", sa.UUID()),
        sa.Column("ip", sa.String(64)),
        sa.Column("outcome", sa.String(20), nullable=False, server_default="success"),
        sa.Column("details", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
    )
    for col in ("action", "actor_id", "created_at", "workspace_id"):
        op.create_index(f"ix_audit_events_{col}", "audit_events", [col])
    # Append-only: no UPDATE ever; DELETE only from the retention job, which sets modai.retention = 'on'
    # for its own transaction.
    op.execute("""
        CREATE FUNCTION audit_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP = 'UPDATE' THEN
            RAISE EXCEPTION 'audit_events is append-only';
          END IF;
          IF coalesce(current_setting('modai.retention', true), '') <> 'on' THEN
            RAISE EXCEPTION 'audit_events rows can only be removed by the retention job';
          END IF;
          RETURN OLD;
        END $$;
    """)
    op.execute("""
        CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events
        FOR EACH ROW EXECUTE FUNCTION audit_events_guard();
    """)

    op.create_table(
        "platform_settings",
        sa.Column("key", sa.String(100), primary_key=True),
        sa.Column("value", JSONB),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_by", sa.UUID()),
    )

    op.create_table(
        "inference_logs",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("model", sa.String(200), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=False),
        sa.Column("first_token_ms", sa.Integer()),
        sa.Column("input_chars", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("output_chars", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ok", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_index("ix_inference_logs_created_at", "inference_logs", ["created_at"])


def downgrade() -> None:
    op.drop_table("inference_logs")
    op.drop_table("platform_settings")
    op.execute("DROP TRIGGER IF EXISTS audit_events_append_only ON audit_events")
    op.execute("DROP FUNCTION IF EXISTS audit_events_guard()")
    op.drop_table("audit_events")
    op.drop_column("messages", "agent")
    op.drop_column("sources", "visibility")
    op.drop_index("ix_collections_published", "collections")
    op.drop_index("ix_collections_published_by", "collections")
    for col in ("published_by", "published_at", "audience", "published"):
        op.drop_column("collections", col)
    op.drop_index("ix_workspaces_org_unit_id", "workspaces")
    op.drop_column("workspaces", "org_unit_id")
    op.drop_column("workspaces", "description")
    op.drop_constraint("uq_users_external_id", "users", type_="unique")
    op.drop_index("ix_users_org_unit_id", "users")
    op.execute("UPDATE users SET password_hash = '' WHERE password_hash IS NULL")
    op.alter_column("users", "password_hash", existing_type=sa.String(300), nullable=False)
    for col in ("last_login_at", "external_id", "auth_provider", "status", "org_unit_id", "admin_role", "campus_role"):
        op.drop_column("users", col)
    op.drop_table("org_units")
