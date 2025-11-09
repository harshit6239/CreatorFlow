from __future__ import annotations

from http import HTTPStatus
from typing import Any, Sequence
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models import Pipeline

router = APIRouter(prefix="/pipelines", tags=["pipelines"])


class PipelineCreate(BaseModel):
    project_id: UUID
    name: str = Field(..., max_length=255)
    trigger_json: dict[str, Any] = Field(default_factory=dict)
    steps_json: list[dict[str, Any]] = Field(default_factory=list)
    enabled: bool = True


class PipelineRead(BaseModel):
    id: UUID
    project_id: UUID
    name: str
    trigger_json: dict
    steps_json: list[dict[str, Any]]
    enabled: bool

    model_config = {
        "from_attributes": True,
    }


class PipelineUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    trigger_json: dict[str, Any] | None = None
    steps_json: list[dict[str, Any]] | None = None
    enabled: bool | None = None


class TriggerSchema(BaseModel):
    type: str = Field(default="manual", max_length=128)
    config: dict[str, Any] = Field(default_factory=dict)

    model_config = {
        "extra": "allow",
    }


class StepSchema(BaseModel):
    type: str = Field(..., max_length=128)
    name: str | None = Field(default=None, max_length=255)
    config: dict[str, Any] = Field(default_factory=dict)
    when: dict[str, Any] | None = None

    model_config = {
        "extra": "allow",
    }


def _validate_pipeline_definition(
    trigger_json: dict[str, Any] | None,
    steps_json: list[dict[str, Any]] | None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    try:
        trigger_model = TriggerSchema.model_validate(trigger_json or {})
    except ValidationError as exc:  # pragma: no cover - defensive path
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"trigger_json": exc.errors()},
        ) from exc

    if steps_json is None:
        steps_data: list[dict[str, Any]] = []
    elif not isinstance(steps_json, list):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="steps_json must be an array of objects",
        )
    else:
        steps_data = steps_json

    normalized_steps: list[dict[str, Any]] = []
    for index, step_payload in enumerate(steps_data):
        try:
            step_model = StepSchema.model_validate(step_payload or {})
        except ValidationError as exc:  # pragma: no cover - defensive path
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"steps_json": {"index": index, "errors": exc.errors()}},
            ) from exc
        normalized_steps.append(step_model.model_dump())

    return trigger_model.model_dump(), normalized_steps


@router.get("", response_model=list[PipelineRead])
async def list_pipelines(
    project_id: UUID | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
) -> list[Pipeline]:
    stmt = select(Pipeline)
    if project_id:
        stmt = stmt.where(Pipeline.project_id == project_id)
    result = await session.execute(stmt)
    pipelines: Sequence[Pipeline] = result.scalars().all()
    return list(pipelines)


@router.post("", status_code=status.HTTP_201_CREATED, response_model=PipelineRead)
async def create_pipeline(
    payload: PipelineCreate,
    session: AsyncSession = Depends(get_session),
) -> Pipeline:
    trigger_json, steps_json = _validate_pipeline_definition(
        payload.trigger_json,
        payload.steps_json,
    )

    pipeline = Pipeline(
        project_id=payload.project_id,
        name=payload.name,
        trigger_json=trigger_json,
        steps_json=steps_json,
        enabled=payload.enabled,
    )
    session.add(pipeline)

    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(
            status_code=HTTPStatus.BAD_REQUEST,
            detail="Could not create pipeline",
        ) from exc

    await session.refresh(pipeline)
    return pipeline


@router.patch("/{pipeline_id}", response_model=PipelineRead)
async def update_pipeline(
    pipeline_id: UUID,
    payload: PipelineUpdate,
    session: AsyncSession = Depends(get_session),
) -> Pipeline:
    pipeline = await session.get(Pipeline, pipeline_id)
    if not pipeline:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found")

    update_data = payload.model_dump(exclude_unset=True)

    if "trigger_json" in update_data or "steps_json" in update_data:
        source_trigger = update_data.get("trigger_json", pipeline.trigger_json)
        source_steps = update_data.get("steps_json", pipeline.steps_json)
        validated_trigger, validated_steps = _validate_pipeline_definition(source_trigger, source_steps)
        if "trigger_json" in update_data:
            pipeline.trigger_json = validated_trigger
        if "steps_json" in update_data:
            pipeline.steps_json = validated_steps

    if "name" in update_data and update_data["name"] is not None:
        pipeline.name = update_data["name"]
    if "enabled" in update_data and update_data["enabled"] is not None:
        pipeline.enabled = update_data["enabled"]

    await session.commit()
    await session.refresh(pipeline)
    return pipeline


@router.delete("/{pipeline_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_pipeline(
    pipeline_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> Response:
    pipeline = await session.get(Pipeline, pipeline_id)
    if not pipeline:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found")

    await session.delete(pipeline)
    await session.commit()

    return Response(status_code=status.HTTP_204_NO_CONTENT)
