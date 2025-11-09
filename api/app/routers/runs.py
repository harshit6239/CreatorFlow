from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.celery_app import execute_run
from app.core.db import get_session
from app.models import Pipeline, Run

router = APIRouter(prefix="/runs", tags=["runs"])


class RunCreate(BaseModel):
    pipeline_id: UUID
    payload: dict[str, Any] = Field(default_factory=dict)


class RunRead(BaseModel):
    id: UUID
    pipeline_id: UUID
    status: str
    payload: dict[str, Any]
    logs: list[str]
    started_at: datetime
    finished_at: datetime | None


def _serialize_run(run: Run) -> RunRead:
    logs = run.logs.splitlines() if run.logs else []
    payload = run.payload_json or {}
    return RunRead(
        id=run.id,
        pipeline_id=run.pipeline_id,
        status=run.status,
        payload=payload,
        logs=logs,
        started_at=run.started_at,
        finished_at=run.finished_at,
    )


@router.post("", status_code=status.HTTP_201_CREATED, response_model=RunRead)
async def create_run(
    payload: RunCreate,
    session: AsyncSession = Depends(get_session),
) -> RunRead:
    pipeline = await session.get(Pipeline, payload.pipeline_id)
    if not pipeline:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found")

    run = Run(
        pipeline_id=payload.pipeline_id,
        status="queued",
        payload_json=payload.payload or None,
    )
    session.add(run)
    await session.commit()
    await session.refresh(run)

    execute_run.delay(str(run.id))

    return _serialize_run(run)


@router.get("/{run_id}", response_model=RunRead)
async def get_run(
    run_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> RunRead:
    run = await session.get(Run, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    return _serialize_run(run)
