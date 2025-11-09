from __future__ import annotations

import mimetypes
import os
from datetime import datetime
from typing import Any, Sequence
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.db import get_session
from app.core.media import build_thumbnail_url, get_thumbnail_candidate, resolve_thumbnail_path
from app.models import Asset, Version

router = APIRouter(prefix="/assets", tags=["assets"])


class VersionRead(BaseModel):
    id: UUID
    tag: str
    metadata: dict[str, Any] = Field(default_factory=dict, alias="metadata_json")
    created_at: datetime
    thumbnail_url: str | None = None

    model_config = {
        "from_attributes": True,
        "populate_by_name": True,
    }


class AssetRead(BaseModel):
    id: UUID
    project_id: UUID
    path: str
    media_type: str
    hash: str
    created_at: datetime
    latest_version_tag: str | None = None
    latest_version_thumb: str | None = None


class AssetDetail(AssetRead):
    versions: list[VersionRead] = Field(default_factory=list)


@router.get("/{asset_id}", response_model=AssetDetail)
async def get_asset(
    asset_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> AssetDetail:
    stmt = (
        select(Asset)
        .where(Asset.id == asset_id)
        .options(selectinload(Asset.versions))
    )
    result = await session.execute(stmt)
    asset: Asset | None = result.scalar_one_or_none()

    if not asset:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Asset not found",
        )

    versions_raw: Sequence[Version] = sorted(
        asset.versions,
        key=lambda version: version.created_at or datetime.min,
        reverse=True,
    )

    versions = []
    for version in versions_raw:
        base = VersionRead.model_validate(version)
        thumbnail_url = build_thumbnail_url(asset.id, version.id, base.metadata)
        versions.append(base.model_copy(update={"thumbnail_url": thumbnail_url}))

    latest_version = versions[0] if versions else None
    latest_tag = latest_version.tag if latest_version else None
    latest_thumb = latest_version.thumbnail_url if latest_version else None

    return AssetDetail(
        id=asset.id,
        project_id=asset.project_id,
        path=asset.path,
        media_type=asset.media_type,
        hash=asset.hash,
        created_at=asset.created_at,
        latest_version_tag=latest_tag,
        latest_version_thumb=latest_thumb,
        versions=versions,
    )


@router.get("/{asset_id}/versions/{version_id}/thumbnail")
async def get_version_thumbnail(
    asset_id: UUID,
    version_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> Response:
    stmt = select(Version).where(Version.id == version_id, Version.asset_id == asset_id)
    result = await session.execute(stmt)
    version: Version | None = result.scalar_one_or_none()

    if not version:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found")

    candidate = get_thumbnail_candidate(version.metadata_json)
    if not candidate:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail not available")

    file_path = resolve_thumbnail_path(version.metadata_json)
    if file_path:
        media_type = mimetypes.guess_type(str(file_path))[0] or "image/png"
        return FileResponse(str(file_path), media_type=media_type)

    response = await _fetch_thumbnail_via_agent(candidate)
    if response is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail not available")

    return response


AGENT_BASE_URL = os.getenv("CREATORFLOW_AGENT_URL", "http://localhost:19191")


async def _fetch_thumbnail_via_agent(candidate: str) -> Response | None:
    url = f"{AGENT_BASE_URL.rstrip('/')}/agent/file"
    params = {"path": candidate}

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.get(url, params=params)
            response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == status.HTTP_404_NOT_FOUND:
            return None
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Failed to fetch thumbnail from agent") from exc
    except httpx.HTTPError as exc:  # pragma: no cover - network failure
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Failed to contact agent") from exc

    media_type = response.headers.get("content-type") or "image/png"
    return Response(content=response.content, media_type=media_type)
