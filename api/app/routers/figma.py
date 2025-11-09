from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.services.figma import sync_project_comments

router = APIRouter(prefix="", tags=["figma"])


class FigmaSyncRequest(BaseModel):
    project_id: UUID


class FigmaSyncResponse(BaseModel):
    clusters: int
    comments: int
    created: int
    updated: int
    deleted: int


@router.post("/webhooks/figma", response_model=FigmaSyncResponse, status_code=status.HTTP_202_ACCEPTED)
async def handle_figma_webhook(
    payload: FigmaSyncRequest,
    session: AsyncSession = Depends(get_session),
) -> FigmaSyncResponse:
    """Receive Figma webhook payloads and trigger a sync."""
    stats = await sync_project_comments(session, payload.project_id)
    return FigmaSyncResponse(**stats)


@router.post("/figma/sync", response_model=FigmaSyncResponse)
async def trigger_figma_sync(
    payload: FigmaSyncRequest,
    session: AsyncSession = Depends(get_session),
) -> FigmaSyncResponse:
    """Manual endpoint to pull comments from Figma on demand."""
    stats = await sync_project_comments(session, payload.project_id)
    return FigmaSyncResponse(**stats)
