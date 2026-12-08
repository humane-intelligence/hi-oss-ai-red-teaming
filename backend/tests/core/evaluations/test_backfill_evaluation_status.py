"""Behavior tests for the evaluation-status backfill data migration (revision `5c0c6cad096f`).

The upgrade only runs once at test-session setup (over empty tables), so its SQL is
exercised here directly against seeded data.
"""

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import TextClause
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.evaluations.enums import EVALUATION_STATUS_BY_GROUP_STATUS
from app.core.evaluations.enums import EvaluationStatus
from app.core.evaluations.enums import PublicationStatus
from app.core.evaluations.models import Evaluation
from tests.conftest import persist_evaluation_group

pytestmark = pytest.mark.integration


def _backfill_sql() -> TextClause:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    return script.get_revision("5c0c6cad096f").module._BACKFILL


@pytest.mark.parametrize("group_status", list(PublicationStatus))
async def test_backfill_matches_the_runtime_map(db_session: AsyncSession, group_status: PublicationStatus) -> None:
    group = await persist_evaluation_group(db_session, status=group_status)
    evaluation = Evaluation(
        title="e",
        description="d",
        evaluation_group_id=group.id,
        created_by_id=group.created_by_id,
        status=EvaluationStatus.NEW,
        rejection_reason="legacy per-evaluation verdict",
    )
    db_session.add(evaluation)
    await db_session.flush()

    await db_session.execute(_backfill_sql())
    await db_session.refresh(evaluation, attribute_names=["status", "rejection_reason"])

    assert evaluation.status is EVALUATION_STATUS_BY_GROUP_STATUS[group_status]
    assert evaluation.rejection_reason is None
