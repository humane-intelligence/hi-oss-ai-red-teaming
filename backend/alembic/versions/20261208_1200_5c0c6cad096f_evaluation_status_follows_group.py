"""evaluation status follows group

Revision ID: 5c0c6cad096f
Revises: 51936c9ff5f4
Create Date: 2026-12-08 12:00:00.000000
"""

from collections.abc import Sequence

from sqlalchemy import text

from alembic import op

revision: str = "5c0c6cad096f"
down_revision: str | None = "51936c9ff5f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# A frozen copy of `EVALUATION_STATUS_BY_GROUP_STATUS`: a migration must not follow later edits of the map.
_BACKFILL = text(
    """
    UPDATE evaluations AS e
    SET status = (CASE g.status
        WHEN 'draft' THEN 'draft'
        WHEN 'changes_requested' THEN 'draft'
        WHEN 'pending_approval' THEN 'under_review'
        WHEN 'approved' THEN 'approved'
        WHEN 'not_approved' THEN 'rejected'
        WHEN 'published' THEN 'published'
        WHEN 'inactive' THEN 'completed'
    END)::evaluationstatus,
        rejection_reason = NULL
    FROM evaluation_groups AS g
    WHERE g.id = e.evaluation_group_id
    """
)


def upgrade() -> None:
    op.execute(_BACKFILL)


def downgrade() -> None:
    # The per-evaluation statuses the backfill overwrote are gone; `new` is the old create default.
    op.execute("UPDATE evaluations SET status = 'new'")
