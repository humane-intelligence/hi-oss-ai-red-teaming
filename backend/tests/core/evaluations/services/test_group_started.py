"""`EvaluationGroup.started_at`: stamped by the first conversation created while the group is published."""

from datetime import UTC
from datetime import datetime
from uuid import uuid4

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import TextClause
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ai_gateway.enums import ProviderVendor
from app.core.ai_gateway.models import AiModel
from app.core.conversations.models import Conversation
from app.core.conversations.models import ConversationGroup
from app.core.conversations.services.conversations import create_conversation
from app.core.conversations.services.groups import ConversationSpec
from app.core.conversations.services.groups import create_conversation_group
from app.core.evaluations.enums import PublicationStatus
from app.core.evaluations.models import Evaluation
from app.core.evaluations.models import EvaluationAiModel
from app.core.evaluations.models import EvaluationGroup
from app.core.evaluations.models import Scenario
from tests.conftest import persist_evaluation_group

pytestmark = pytest.mark.integration


async def _graph(
    db_session: AsyncSession, status: PublicationStatus
) -> tuple[EvaluationGroup, Evaluation, EvaluationAiModel, Scenario]:
    group = await persist_evaluation_group(db_session, status=status)
    evaluation = Evaluation(
        title="Eval", description="d", evaluation_group_id=group.id, created_by_id=group.created_by_id
    )
    db_session.add(evaluation)
    await db_session.flush()
    alias = f"m-{uuid4().hex[:8]}"
    model = AiModel(name=alias, model_alias=alias, provider=ProviderVendor.ANTHROPIC, provider_model_id=f"{alias}-id")
    db_session.add(model)
    await db_session.flush()
    assignment = EvaluationAiModel(evaluation_id=evaluation.id, model_id=model.id)
    scenario = Scenario(name="s", description="d", evaluation_id=evaluation.id, position=0)
    db_session.add_all([assignment, scenario])
    await db_session.flush()
    return group, evaluation, assignment, scenario


async def _start_conversation_group(
    db_session: AsyncSession,
    group: EvaluationGroup,
    evaluation: Evaluation,
    assignment: EvaluationAiModel,
    scenario: Scenario,
) -> ConversationGroup:
    conversation_group, _ = await create_conversation_group(
        db_session,
        user_id=group.created_by_id,
        evaluation_id=evaluation.id,
        scenario_id=scenario.id,
        name="batch",
        models=[ConversationSpec(assignment_id=assignment.id, parameters={}, title=None)],
    )
    return conversation_group


async def _started_at(db_session: AsyncSession, group: EvaluationGroup) -> datetime | None:
    await db_session.refresh(group, attribute_names=["started_at"])
    return group.started_at


async def test_first_conversation_in_a_published_group_starts_it(db_session: AsyncSession) -> None:
    group, evaluation, assignment, scenario = await _graph(db_session, PublicationStatus.PUBLISHED)
    # A value the transaction's now() can't produce, so an unpinned UPDATE would show.
    last_edit = datetime(2020, 1, 1, tzinfo=UTC)
    group.updated_at = last_edit
    await db_session.flush()

    await _start_conversation_group(db_session, group, evaluation, assignment, scenario)

    assert await _started_at(db_session, group) is not None
    await db_session.refresh(group, attribute_names=["updated_at"])
    assert group.updated_at == last_edit


async def test_a_try_out_before_publishing_does_not_start_the_group(db_session: AsyncSession) -> None:
    group, evaluation, assignment, scenario = await _graph(db_session, PublicationStatus.APPROVED)

    await _start_conversation_group(db_session, group, evaluation, assignment, scenario)

    assert await _started_at(db_session, group) is None


async def test_a_later_conversation_keeps_the_first_start(db_session: AsyncSession) -> None:
    group, evaluation, assignment, scenario = await _graph(db_session, PublicationStatus.PUBLISHED)
    conversation_group = await _start_conversation_group(db_session, group, evaluation, assignment, scenario)
    first = await _started_at(db_session, group)

    await create_conversation(
        db_session,
        user_id=group.created_by_id,
        evaluation_id=evaluation.id,
        evaluation_ai_model_id=assignment.id,
        scenario_id=scenario.id,
        parameters={},
        conversation_group_id=conversation_group.id,
    )

    assert await _started_at(db_session, group) == first


async def test_a_conversation_added_after_publishing_starts_the_group(db_session: AsyncSession) -> None:
    # The conversation group was opened as a try-out; adding to it once the group is live counts.
    group, evaluation, assignment, scenario = await _graph(db_session, PublicationStatus.APPROVED)
    conversation_group = await _start_conversation_group(db_session, group, evaluation, assignment, scenario)
    group.status = PublicationStatus.PUBLISHED
    await db_session.flush()

    await create_conversation(
        db_session,
        user_id=group.created_by_id,
        evaluation_id=evaluation.id,
        evaluation_ai_model_id=assignment.id,
        scenario_id=scenario.id,
        parameters={},
        conversation_group_id=conversation_group.id,
    )

    assert await _started_at(db_session, group) is not None


def _backfill_sql() -> TextClause:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    return script.get_revision("15e01b810656").module._BACKFILL


async def _persist_conversation(
    db_session: AsyncSession,
    group: EvaluationGroup,
    evaluation: Evaluation,
    assignment: EvaluationAiModel,
    scenario: Scenario,
    created_at: datetime,
) -> Conversation:
    conversation_group = ConversationGroup(
        user_id=group.created_by_id, evaluation_id=evaluation.id, name="g", scenario_id=scenario.id
    )
    db_session.add(conversation_group)
    await db_session.flush()
    conversation = Conversation(
        user_id=group.created_by_id,
        evaluation_id=evaluation.id,
        evaluation_ai_model_id=assignment.id,
        conversation_group_id=conversation_group.id,
        scenario_id=scenario.id,
        created_at=created_at,
    )
    db_session.add(conversation)
    await db_session.flush()
    return conversation


_NINE = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("status", "with_conversation", "started"),
    [
        (PublicationStatus.PUBLISHED, True, True),
        (PublicationStatus.PUBLISHED, False, False),
        (PublicationStatus.APPROVED, True, False),
        (PublicationStatus.INACTIVE, True, False),
    ],
)
async def test_backfill_starts_published_groups_that_have_conversations(
    db_session: AsyncSession, status: PublicationStatus, with_conversation: bool, started: bool
) -> None:
    group, evaluation, assignment, scenario = await _graph(db_session, status)
    if with_conversation:
        await _persist_conversation(db_session, group, evaluation, assignment, scenario, _NINE)

    await db_session.execute(_backfill_sql())

    assert await _started_at(db_session, group) == (_NINE if started else None)


async def test_backfill_takes_the_earliest_conversation(db_session: AsyncSession) -> None:
    group, evaluation, assignment, scenario = await _graph(db_session, PublicationStatus.PUBLISHED)
    await _persist_conversation(db_session, group, evaluation, assignment, scenario, datetime(2026, 12, 2, tzinfo=UTC))
    await _persist_conversation(db_session, group, evaluation, assignment, scenario, _NINE)

    await db_session.execute(_backfill_sql())

    assert await _started_at(db_session, group) == _NINE


@pytest.mark.parametrize("deleted", ["conversation", "evaluation"])
async def test_backfill_ignores_deleted_conversations_and_evaluations(db_session: AsyncSession, deleted: str) -> None:
    group, evaluation, assignment, scenario = await _graph(db_session, PublicationStatus.PUBLISHED)
    conversation = await _persist_conversation(db_session, group, evaluation, assignment, scenario, _NINE)
    (conversation if deleted == "conversation" else evaluation).deleted_at = datetime.now(UTC)
    await db_session.flush()

    await db_session.execute(_backfill_sql())

    assert await _started_at(db_session, group) is None
