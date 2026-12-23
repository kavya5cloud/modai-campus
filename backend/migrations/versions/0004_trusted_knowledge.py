"""trusted knowledge: document owners, verification and review periods

Additive only. Existing documents are owned by whoever created them.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-23
"""
import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("owner_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="SET NULL", name="fk_documents_owner")))
    op.add_column("documents", sa.Column("verified_at", sa.DateTime(timezone=True)))
    op.add_column("documents", sa.Column("verified_by", sa.UUID(), sa.ForeignKey("users.id", ondelete="SET NULL", name="fk_documents_verified_by")))
    op.add_column("documents", sa.Column("verified_version", sa.Integer()))
    op.add_column("documents", sa.Column("review_interval_days", sa.Integer()))
    op.create_index("ix_documents_owner_id", "documents", ["owner_id"])
    op.execute("UPDATE documents SET owner_id = created_by WHERE owner_id IS NULL")


def downgrade() -> None:
    op.drop_index("ix_documents_owner_id", "documents")
    for col in ("review_interval_days", "verified_version", "verified_by", "verified_at", "owner_id"):
        op.drop_column("documents", col)
