from __future__ import annotations

import hashlib
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Sequence
from uuid import UUID

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Asset, Feedback, Project, Version

FIGMA_API_BASE = "https://api.figma.com/v1"
FIGMA_SOURCE = "figma"
ACTION_VERBS = {
    "fix",
    "update",
    "change",
    "adjust",
    "remove",
    "add",
    "rename",
    "move",
    "align",
    "increase",
    "decrease",
    "replace",
    "improve",
    "clarify",
    "simplify",
    "refine",
}
TOKEN_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]+")


async def sync_project_comments(session: AsyncSession, project_id: UUID) -> Dict[str, int]:
    project = await session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    if not project.figma_file_key or not project.figma_access_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Project is missing Figma credentials",
        )

    comments = await _fetch_figma_comments(project.figma_access_token, project.figma_file_key)
    asset = await _ensure_figma_asset(session, project)
    await _ensure_figma_preview_version(session, asset, project.figma_access_token, project.figma_file_key)

    existing_result = await session.execute(
        select(Feedback).where(Feedback.asset_id == asset.id, Feedback.source == FIGMA_SOURCE)
    )
    existing_feedbacks: Sequence[Feedback] = existing_result.scalars().all()
    existing_by_key: dict[str, Feedback] = {}
    for feedback in existing_feedbacks:
        metadata = feedback.metadata_json or {}
        key = metadata.get("cluster_key") or metadata.get("node_id")
        if isinstance(key, str):
            existing_by_key[key] = feedback

    clusters = _cluster_comments(comments)

    created = 0
    updated = 0
    total_comments = 0
    seen_keys: set[str] = set()

    for cluster_key, cluster_comments in clusters.items():
        if not cluster_comments:
            continue
        messages = [comment.get("message", "").strip() for comment in cluster_comments if comment.get("message")]
        if not messages:
            continue

        summary = await _summarize_comments(messages)
        metadata = {
            "cluster_key": cluster_key,
            "node_id": cluster_comments[0].get("node_id"),
            "figma_comment_ids": [comment.get("id") for comment in cluster_comments if comment.get("id")],
            "figma_file_key": project.figma_file_key,
            "comments": [_normalize_comment_payload(comment) for comment in cluster_comments],
        }
        created_at = _earliest_timestamp(cluster_comments)
        text_block = "\n".join(messages)

        existing = existing_by_key.get(cluster_key)
        if existing:
            existing.text = text_block
            existing.summary = summary
            existing.metadata_json = metadata
            existing.created_at = created_at
            updated += 1
        else:
            feedback = Feedback(
                asset_id=asset.id,
                source=FIGMA_SOURCE,
                text=text_block,
                summary=summary,
                metadata_json=metadata,
                created_at=created_at,
            )
            session.add(feedback)
            created += 1

        total_comments += len(cluster_comments)
        seen_keys.add(cluster_key)

    deleted = 0
    for key, feedback in existing_by_key.items():
        if key not in seen_keys:
            session.delete(feedback)
            deleted += 1

    await session.commit()

    return {
        "clusters": len(seen_keys),
        "comments": total_comments,
        "created": created,
        "updated": updated,
        "deleted": deleted,
    }


async def _fetch_figma_comments(token: str, file_key: str) -> List[dict[str, Any]]:
    if token.lower().startswith("bearer "):
        auth_token = token.split(" ", 1)[1]
    else:
        auth_token = token

    headers = {
        "X-Figma-Token": auth_token,
        "Accept": "application/json",
    }
    url = f"{FIGMA_API_BASE}/files/{file_key}/comments"
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.get(url, headers=headers)
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=exc.response.status_code,
            detail=f"Figma API error: {exc.response.text}",
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to reach Figma API: {exc}",
        ) from exc

    comments = payload.get("comments")
    if not isinstance(comments, list):
        return []

    normalized: list[dict[str, Any]] = []
    for item in comments:
        if not isinstance(item, dict):
            continue
        # Skip resolved threads
        if item.get("resolved_at"):
            continue
        normalized.append(item)
    return normalized


async def _fetch_figma_file_details(token: str, file_key: str) -> dict[str, Any] | None:
    if token.lower().startswith("bearer "):
        auth_token = token.split(" ", 1)[1]
    else:
        auth_token = token

    headers = {
        "X-Figma-Token": auth_token,
        "Accept": "application/json",
    }
    url = f"{FIGMA_API_BASE}/files/{file_key}"

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.get(url, headers=headers)
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPError:
        return None

    return payload if isinstance(payload, dict) else None


async def _ensure_figma_asset(session: AsyncSession, project: Project) -> Asset:
    path = f"figma://{project.id}"
    stmt = select(Asset).where(Asset.project_id == project.id, Asset.path == path)
    result = await session.execute(stmt)
    asset = result.scalar_one_or_none()
    if asset:
        return asset

    asset = Asset(
        project_id=project.id,
        path=path,
        media_type="figma",
        hash=_hash_identifier(path),
    )
    session.add(asset)
    await session.flush()
    return asset


async def _ensure_figma_preview_version(
    session: AsyncSession,
    asset: Asset,
    token: str,
    file_key: str,
) -> None:
    if not token or not file_key:
        return

    details = await _fetch_figma_file_details(token, file_key)
    if not details:
        return

    thumbnail_url = details.get("thumbnailUrl") or details.get("thumbnail_url")
    if not isinstance(thumbnail_url, str) or not thumbnail_url.strip():
        return

    stmt = select(Version).where(Version.asset_id == asset.id, Version.tag == "figma")
    result = await session.execute(stmt)
    version = result.scalar_one_or_none()

    metadata = {
        "figma_preview": True,
        "thumbnail_url": thumbnail_url.strip(),
        "thumb": thumbnail_url.strip(),
    }

    if version:
        version.metadata_json = metadata
    else:
        version = Version(
            asset_id=asset.id,
            tag="figma",
            metadata_json=metadata,
        )
        session.add(version)
        await session.flush()


def _hash_identifier(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _cluster_comments(comments: Iterable[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    clusters: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for comment in comments:
        node_id = comment.get("node_id")
        cluster_key = str(node_id) if node_id else str(comment.get("id"))
        clusters[cluster_key].append(comment)

    for items in clusters.values():
        items.sort(key=lambda item: item.get("created_at") or "")
    return clusters


async def _summarize_comments(messages: Sequence[str]) -> str:
    summary = await _summarize_with_gemini(messages)
    if summary:
        return summary
    return _rule_based_summary(messages)


async def _summarize_with_gemini(messages: Sequence[str]) -> str | None:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return None

    payload = {
        "system_instruction": {
            "parts": [
                {
                    "text": (
                        "You summarize design review comments into one actionable sentence."
                        " Focus on key actions designers should take."
                    )
                }
            ]
        },
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": "\n".join(messages),
                    }
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 120,
        },
    }

    url = (
        "https://generativelanguage.googleapis.com/v1/models/"
        "gemini-1.5-flash:generateContent"
        f"?key={api_key}"
    )

    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            response = await client.post(
                url,
                headers={"Content-Type": "application/json"},
                json=payload,
            )
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPError:
        return None

    candidates = data.get("candidates") if isinstance(data, dict) else None
    if not candidates:
        return None

    for candidate in candidates:
        content = candidate.get("content") if isinstance(candidate, dict) else None
        if not isinstance(content, dict):
            continue
        parts = content.get("parts")
        if not isinstance(parts, list):
            continue
        for part in parts:
            if not isinstance(part, dict):
                continue
            text = part.get("text")
            if isinstance(text, str) and text.strip():
                return text.strip()

    return None


def _rule_based_summary(messages: Sequence[str]) -> str:
    verbs_found: set[str] = set()
    noun_counter: Counter[str] = Counter()

    for message in messages:
        tokens = TOKEN_PATTERN.findall(message.lower())
        for index, token in enumerate(tokens):
            if token in ACTION_VERBS:
                verbs_found.add(token)
                if index + 1 < len(tokens):
                    noun_candidate = tokens[index + 1]
                    noun_counter[noun_candidate] += 1
        # also capture nouns following "the" or "this"
        for index, token in enumerate(tokens[:-1]):
            if token in {"the", "this", "these", "that"}:
                noun_counter[tokens[index + 1]] += 1

    summary_parts: list[str] = []
    if verbs_found:
        summary_parts.append("Actions: " + ", ".join(sorted(verb.title() for verb in verbs_found)))

    if noun_counter:
        top_nouns = [noun for noun, _ in noun_counter.most_common(3)]
        summary_parts.append("Focus: " + ", ".join(top_nouns))

    if not summary_parts and messages:
        snippet = messages[0].strip()
        if len(snippet) > 160:
            snippet = snippet[:157] + "..."
        summary_parts.append(snippet)

    return " | ".join(summary_parts)


def _normalize_comment_payload(comment: dict[str, Any]) -> dict[str, Any]:
    user = comment.get("user") or {}
    if isinstance(user, dict):
        handle = user.get("handle")
        name = user.get("name")
    else:
        handle = None
        name = None

    return {
        "id": comment.get("id"),
        "node_id": comment.get("node_id"),
        "message": comment.get("message"),
        "created_at": comment.get("created_at"),
        "resolved_at": comment.get("resolved_at"),
        "user_handle": handle,
        "user_name": name,
        "link": comment.get("link"),
    }


def _earliest_timestamp(comments: Sequence[dict[str, Any]]) -> datetime:
    timestamps: list[datetime] = []
    for comment in comments:
        created_at = comment.get("created_at")
        if not isinstance(created_at, str):
            continue
        parsed = _parse_iso8601(created_at)
        timestamps.append(parsed)

    if not timestamps:
        return datetime.now(timezone.utc)

    return min(timestamps)


def _parse_iso8601(value: str) -> datetime:
    try:
        if value.endswith("Z"):
            value = value[:-1] + "+00:00"
        parsed = datetime.fromisoformat(value)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except ValueError:
        return datetime.now(timezone.utc)
