from __future__ import annotations

from alembic import op

revision = "202510301030"
down_revision = "202510301000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE pipelines ALTER COLUMN steps_json SET DEFAULT '[]'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE pipelines ALTER COLUMN steps_json SET DEFAULT '{}'::jsonb")
