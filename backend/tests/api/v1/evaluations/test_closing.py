"""API tests for `POST /api/v1/evaluations/{id}/close` and `/reopen`."""

from collections.abc import Generator
from contextlib import contextmanager
from datetime import UTC
from datetime import datetime
from uuid import uuid4

import pytest
from fastapi import status
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth.dependencies import current_user
from app.core.auth.models import Role
from app.core.auth.models import User
from app.core.auth.services.users import create_user
from app.core.evaluations.enums import EvaluationGroupAccessLevel
from app.core.evaluations.enums import EvaluationStatus
from app.core.evaluations.enums import PublicationStatus
from app.core.evaluations.models import Evaluation
from app.main import app
from tests.conftest import persist_evaluation_group
from tests.conftest import session_user_from

pytestmark = pytest.mark.integration


@contextmanager
def as_user(user: User) -> Generator[None]:
    app.dependency_overrides[current_user] = lambda: session_user_from(user)
    try:
        yield
    finally:
        app.dependency_overrides.pop(current_user, None)


async def _user(db: AsyncSession, permissions: list[str]) -> User:
    role = Role(name=f"role-{uuid4().hex[:8]}", description="test", permissions=permissions)
    db.add(role)
    await db.flush()
    return await create_user(db, email=f"{uuid4().hex[:8]}@example.com", roles=[role])


async def _owner(db: AsyncSession) -> User:
    return await _user(db, ["evaluations:read", "evaluations:update"])


async def _evaluation(
    db: AsyncSession,
    owner: User,
    *,
    group_status: PublicationStatus = PublicationStatus.PUBLISHED,
    status_: EvaluationStatus = EvaluationStatus.PUBLISHED,
) -> Evaluation:
    group = await persist_evaluation_group(db, status=group_status, created_by_id=owner.id)
    evaluation = Evaluation(
        title="eval", description="d", evaluation_group_id=group.id, created_by_id=owner.id, status=status_
    )
    db.add(evaluation)
    await db.flush()
    return evaluation


async def test_owner_closes_and_reopens(async_client_with_db: AsyncClient, db_session: AsyncSession) -> None:
    owner = await _owner(db_session)
    evaluation = await _evaluation(db_session, owner)

    with as_user(owner):
        closed = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/close")
        reopened = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/reopen")

    assert closed.status_code == status.HTTP_200_OK
    assert closed.json()["status"] == "completed"
    assert reopened.status_code == status.HTTP_200_OK
    assert reopened.json()["status"] == "published"


async def test_manager_closes_someone_elses_evaluation(
    async_client_with_db: AsyncClient, db_session: AsyncSession
) -> None:
    evaluation = await _evaluation(db_session, await _owner(db_session))
    manager = await _user(db_session, ["evaluations:update", "evaluation_groups:manage"])

    with as_user(manager):
        response = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/close")

    assert response.status_code == status.HTTP_200_OK


async def test_close_forbidden_for_non_owner(async_client_with_db: AsyncClient, db_session: AsyncSession) -> None:
    evaluation = await _evaluation(db_session, await _owner(db_session))

    with as_user(await _owner(db_session)):
        response = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/close")

    assert response.status_code == status.HTTP_403_FORBIDDEN


async def test_close_forbidden_without_update_permission(
    async_client_with_db: AsyncClient, db_session: AsyncSession
) -> None:
    owner = await _user(db_session, ["evaluations:read"])
    evaluation = await _evaluation(db_session, owner)

    with as_user(owner):
        response = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/close")

    assert response.status_code == status.HTTP_403_FORBIDDEN


async def test_close_hides_private_group_as_missing(
    async_client_with_db: AsyncClient, db_session: AsyncSession
) -> None:
    owner = await _owner(db_session)
    group = await persist_evaluation_group(
        db_session,
        status=PublicationStatus.PUBLISHED,
        created_by_id=owner.id,
        access_level=EvaluationGroupAccessLevel.INVITATION_ONLY,
    )
    evaluation = Evaluation(title="e", description="d", evaluation_group_id=group.id, created_by_id=owner.id)
    db_session.add(evaluation)
    await db_session.flush()

    with as_user(await _owner(db_session)):
        response = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/close")

    assert response.status_code == status.HTTP_404_NOT_FOUND


@pytest.mark.parametrize(
    ("action", "group_status", "evaluation_status"),
    [
        ("close", PublicationStatus.PUBLISHED, EvaluationStatus.COMPLETED),
        ("close", PublicationStatus.APPROVED, EvaluationStatus.APPROVED),
        ("reopen", PublicationStatus.PUBLISHED, EvaluationStatus.PUBLISHED),
        ("reopen", PublicationStatus.INACTIVE, EvaluationStatus.COMPLETED),
    ],
)
async def test_wrong_state_conflicts(
    async_client_with_db: AsyncClient,
    db_session: AsyncSession,
    action: str,
    group_status: PublicationStatus,
    evaluation_status: EvaluationStatus,
) -> None:
    owner = await _owner(db_session)
    evaluation = await _evaluation(db_session, owner, group_status=group_status, status_=evaluation_status)

    with as_user(owner):
        response = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/{action}")

    assert response.status_code == status.HTTP_409_CONFLICT


async def test_close_unknown_evaluation_is_not_found(
    async_client_with_db: AsyncClient, db_session: AsyncSession
) -> None:
    with as_user(await _owner(db_session)):
        response = await async_client_with_db.post(f"/api/v1/evaluations/{uuid4()}/close")

    assert response.status_code == status.HTTP_404_NOT_FOUND


@pytest.mark.parametrize("action", ["close", "reopen"])
async def test_deleted_evaluation_is_not_found(
    async_client_with_db: AsyncClient, db_session: AsyncSession, action: str
) -> None:
    owner = await _owner(db_session)
    evaluation = await _evaluation(
        db_session, owner, status_=EvaluationStatus.PUBLISHED if action == "close" else EvaluationStatus.COMPLETED
    )
    evaluation.deleted_at = datetime.now(UTC)
    await db_session.flush()

    with as_user(owner):
        response = await async_client_with_db.post(f"/api/v1/evaluations/{evaluation.id}/{action}")

    assert response.status_code == status.HTTP_404_NOT_FOUND
