from __future__ import annotations

from datetime import datetime
from http import HTTPStatus
from typing import Any, Sequence
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.db import get_session
from app.core.media import build_thumbnail_url
from app.models import Asset, Feedback, Project


router = APIRouter(prefix="/projects", tags=["projects"])


class ProjectCreate(BaseModel):
    name: str = Field(..., max_length=255)
    root_path: str = Field(..., min_length=1)
    figma_file_key: str | None = Field(default=None, max_length=255)
    figma_access_token: str | None = Field(default=None, max_length=255)


class ProjectRead(BaseModel):
    id: UUID
    name: str
    root_path: str
    figma_file_key: str | None = None
    figma_access_token: str | None = None
    created_at: datetime

    model_config = {
        "from_attributes": True,
    }


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    root_path: str | None = Field(default=None, min_length=1)
    figma_file_key: str | None = Field(default=None, max_length=255)
    figma_access_token: str | None = Field(default=None, max_length=255)


class ProjectAssetSummary(BaseModel):
    id: UUID
    path: str
    media_type: str
    created_at: datetime
    latest_version_tag: str | None = None
    latest_version_thumb: str | None = None


class ProjectFeedback(BaseModel):
    id: UUID
    asset_id: UUID
    source: str
    text: str | None
    summary: str | None
    created_at: datetime
    metadata: dict[str, Any] = Field(default_factory=dict)

    model_config = {
        "from_attributes": True,
    }


@router.get("", response_model=list[ProjectRead])
async def list_projects(session: AsyncSession = Depends(get_session)) -> list[Project]:
    result = await session.execute(select(Project))
    projects: Sequence[Project] = result.scalars().all()
    return list(projects)


@router.get("/{project_id}", response_model=ProjectRead)
async def get_project(
    project_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> Project:
    project = await session.get(Project, project_id)
    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found",
        )

    return project


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ProjectRead)
async def create_project(
    payload: ProjectCreate,
    session: AsyncSession = Depends(get_session),
) -> Project:
    project = Project(
        name=payload.name,
        root_path=payload.root_path,
        figma_file_key=payload.figma_file_key,
        figma_access_token=payload.figma_access_token,
    )
    session.add(project)

    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(
            status_code=HTTPStatus.BAD_REQUEST,
            detail="Could not create project",
        ) from exc

    await session.refresh(project)
    return project


@router.patch("/{project_id}", response_model=ProjectRead)
async def update_project(
    project_id: UUID,
    payload: ProjectUpdate,
    session: AsyncSession = Depends(get_session),
) -> Project:
    project = await session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    update_data = payload.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(project, field, value)

    await session.commit()
    await session.refresh(project)
    return project


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(
    project_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> Response:
    project = await session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    await session.delete(project)
    await session.commit()

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{project_id}/assets", response_model=list[ProjectAssetSummary])
async def list_project_assets(
    project_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> list[ProjectAssetSummary]:
    stmt = (
        select(Asset)
        .where(Asset.project_id == project_id)
        .options(selectinload(Asset.versions))
        .order_by(Asset.created_at.desc())
    )
    result = await session.execute(stmt)
    assets: Sequence[Asset] = result.scalars().all()

    summaries: list[ProjectAssetSummary] = []
    for asset in assets:
        versions = sorted(
            asset.versions,
            key=lambda version: version.created_at or datetime.min,
            reverse=True,
        )
        latest_version = versions[0] if versions else None
        latest_tag = latest_version.tag if latest_version else None
        latest_thumb = (
            build_thumbnail_url(asset.id, latest_version.id, latest_version.metadata_json)
            if latest_version
            else None
        )

        summaries.append(
            ProjectAssetSummary(
                id=asset.id,
                path=asset.path,
                media_type=asset.media_type,
                created_at=asset.created_at,
                latest_version_tag=latest_tag,
                latest_version_thumb=latest_thumb,
            )
        )

    return summaries


@router.get("/{project_id}/feedback", response_model=list[ProjectFeedback])
async def list_project_feedback(
    project_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> list[ProjectFeedback]:
    stmt = (
        select(Feedback)
        .join(Asset, Feedback.asset_id == Asset.id)
        .where(Asset.project_id == project_id)
        .order_by(Feedback.created_at.desc())
    )
    result = await session.execute(stmt)
    feedback_rows: Sequence[Feedback] = result.scalars().all()

    payload: list[ProjectFeedback] = []
    for item in feedback_rows:
        metadata = item.metadata_json or {}
        payload.append(
            ProjectFeedback(
                id=item.id,
                asset_id=item.asset_id,
                source=item.source,
                text=item.text,
                summary=item.summary,
                created_at=item.created_at,
                metadata=metadata if isinstance(metadata, dict) else {},
            )
        )

    return payload
