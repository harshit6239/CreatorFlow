from __future__ import annotations

import os
from datetime import datetime
from typing import Any
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.media import build_thumbnail_url
from app.models import Asset, Version

AGENT_BASE_URL = os.getenv("CREATORFLOW_AGENT_URL", "http://localhost:19191")

router = APIRouter(prefix="/search", tags=["search"])


class SearchPayload(BaseModel):
    query: str = Field(..., min_length=1)
    top_k: int = Field(default=5, ge=1, le=100)


class AssetSummary(BaseModel):
    id: UUID
    project_id: UUID
    path: str
    media_type: str
    created_at: datetime

    model_config = {
        "from_attributes": True,
    }


class VersionSummary(BaseModel):
    id: UUID
    asset_id: UUID
    tag: str
    metadata: dict[str, Any]
    created_at: datetime
    thumbnail_url: str | None = None


class SearchHit(BaseModel):
    id: str
    score: float
    metadata: dict[str, Any] = Field(default_factory=dict)
    asset: AssetSummary | None = None
    version: VersionSummary | None = None


class SearchResponse(BaseModel):
    results: list[SearchHit]


def _normalize_uuid(value: Any) -> UUID | None:
    try:
        return UUID(str(value))
    except (TypeError, ValueError, AttributeError):  # pragma: no cover - defensive
        return None


async def _call_agent_search(query: str, top_k: int) -> list[dict[str, Any]]:
    url = f"{AGENT_BASE_URL.rstrip('/')}/agent/search"
    payload = {"query": query, "top_k": top_k}

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(url, json=payload)
            response.raise_for_status()
    except httpx.HTTPError as exc:  # pragma: no cover - network failure
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"agent search request failed: {exc}",
        ) from exc

    data = response.json()
    results = data.get("results")
    if not isinstance(results, list):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="agent search response malformed",
        )

    normalized: list[dict[str, Any]] = []
    for item in results:
        if isinstance(item, dict):
            normalized.append(item)
    return normalized


def _build_version_summary(version: Version) -> VersionSummary:
    return VersionSummary(
        id=version.id,
        asset_id=version.asset_id,
        tag=version.tag,
        metadata=version.metadata_json or {},
        created_at=version.created_at,
        thumbnail_url=build_thumbnail_url(version.asset_id, version.id, version.metadata_json),
    )


@router.post("", response_model=SearchResponse)
async def search_media(
    payload: SearchPayload,
    session: AsyncSession = Depends(get_session),
) -> SearchResponse:
    query = payload.query.strip()
    if not query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="query must not be empty",
        )

    results = await _call_agent_search(query, payload.top_k)

    asset_ids: set[UUID] = set()
    version_ids: set[UUID] = set()
    for item in results:
        metadata = item.get("metadata")
        if not isinstance(metadata, dict):
            continue
        asset_uuid = _normalize_uuid(metadata.get("asset_id"))
        if asset_uuid:
            asset_ids.add(asset_uuid)
        version_uuid = _normalize_uuid(metadata.get("version_id"))
        if version_uuid:
            version_ids.add(version_uuid)

    asset_map: dict[UUID, Asset] = {}
    if asset_ids:
        result = await session.execute(select(Asset).where(Asset.id.in_(list(asset_ids))))
        assets = result.scalars().all()
        asset_map = {asset.id: asset for asset in assets}

    version_map: dict[UUID, Version] = {}
    if version_ids:
        result = await session.execute(select(Version).where(Version.id.in_(list(version_ids))))
        versions = result.scalars().all()
        version_map = {version.id: version for version in versions}

    enriched: list[SearchHit] = []
    for item in results:
        metadata = item.get("metadata")
        metadata_payload = metadata if isinstance(metadata, dict) else {}

        asset_summary: AssetSummary | None = None
        asset_uuid = _normalize_uuid(metadata_payload.get("asset_id"))
        if asset_uuid:
            asset = asset_map.get(asset_uuid)
            if asset:
                asset_summary = AssetSummary.model_validate(asset)

        version_summary: VersionSummary | None = None
        version_uuid = _normalize_uuid(metadata_payload.get("version_id"))
        if version_uuid:
            version = version_map.get(version_uuid)
            if version:
                version_summary = _build_version_summary(version)

        raw_id = item.get("id")
        hit_id = raw_id if isinstance(raw_id, str) else (str(raw_id) if raw_id is not None else "")

        raw_score = item.get("score")
        score = float(raw_score) if isinstance(raw_score, (int, float)) else 0.0

        enriched.append(
            SearchHit(
                id=hit_id,
                score=score,
                metadata=metadata_payload if isinstance(metadata_payload, dict) else {},
                asset=asset_summary,
                version=version_summary,
            )
        )

    return SearchResponse(results=enriched)
