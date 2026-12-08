"""Close and reopen a single evaluation inside a published group.

The only per-evaluation lifecycle move: every other stage comes from the group
(`publication._save`). Authorized like any evaluation write — the group's owner or
an `evaluation_groups:manage` holder.
"""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth.roles import Permission
from app.core.evaluations.enums import EvaluationStatus
from app.core.evaluations.enums import PublicationStatus
from app.core.evaluations.models import Evaluation
from app.core.evaluations.services.evaluations import authorize_evaluation_mutation
from app.core.evaluations.services.evaluations import get_evaluation
from app.core.evaluations.services.evaluations import lock_group_status
from app.core.exceptions import ConflictError


async def _move(
    session: AsyncSession,
    evaluation_id: UUID,
    *,
    caller_id: UUID,
    can_manage: bool,
    source: EvaluationStatus,
    target: EvaluationStatus,
) -> tuple[Evaluation, EvaluationStatus]:
    group_id, _ = await authorize_evaluation_mutation(
        session, evaluation_id, caller_id=caller_id, can_manage=can_manage, permission=Permission.EVALUATIONS_UPDATE
    )
    # A finish landing between this check and the write would be overwritten by a reopen.
    group_status = await lock_group_status(session, group_id)
    evaluation = await get_evaluation(session, evaluation_id, for_update=True)
    previous_status = evaluation.status
    if group_status is not PublicationStatus.PUBLISHED or evaluation.status is not source:
        raise ConflictError(
            f"Cannot move evaluation {evaluation.id} from '{evaluation.status}' to '{target}' "
            f"while its group is '{group_status}'."
        )
    evaluation.status = target
    session.add(evaluation)
    await session.flush()
    await session.refresh(evaluation, attribute_names=["updated_at"])
    return evaluation, previous_status


async def close_evaluation(
    session: AsyncSession, evaluation_id: UUID, *, caller_id: UUID, can_manage: bool
) -> tuple[Evaluation, EvaluationStatus]:
    """End one evaluation early (`published → completed`) while the rest of the group runs on.

    Returns the evaluation and its prior status (for the audit `before`).

    Raises:
        NotFoundError: If the evaluation is missing or its group is not visible to the caller.
        ForbiddenError: If the caller lacks write access to the group.
        ConflictError: If the group is not `published` or the evaluation is not `published`.
    """
    return await _move(
        session,
        evaluation_id,
        caller_id=caller_id,
        can_manage=can_manage,
        source=EvaluationStatus.PUBLISHED,
        target=EvaluationStatus.COMPLETED,
    )


async def reopen_evaluation(
    session: AsyncSession, evaluation_id: UUID, *, caller_id: UUID, can_manage: bool
) -> tuple[Evaluation, EvaluationStatus]:
    """Undo a close (`completed → published`); only while the group is still published.

    Returns the evaluation and its prior status (for the audit `before`).

    Raises:
        NotFoundError: If the evaluation is missing or its group is not visible to the caller.
        ForbiddenError: If the caller lacks write access to the group.
        ConflictError: If the group is not `published` or the evaluation is not `completed`.
    """
    return await _move(
        session,
        evaluation_id,
        caller_id=caller_id,
        can_manage=can_manage,
        source=EvaluationStatus.COMPLETED,
        target=EvaluationStatus.PUBLISHED,
    )
