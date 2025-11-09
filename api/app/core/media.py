from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID

_HTTP_PREFIXES = ("http://", "https://", "data:")


def _extract_thumbnail_candidate(metadata: dict[str, Any] | None) -> str | None:
    if not metadata:
        return None

    for key in (
        "thumbnail_url",
        "thumbnailUrl",
        "thumb",
        "thumb_path",
        "thumbnail_path",
        "source_frame_path",
    ):
        value = metadata.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return None


def get_thumbnail_candidate(metadata: dict[str, Any] | None) -> str | None:
    """Expose the raw thumbnail location stored in version metadata."""

    candidate = _extract_thumbnail_candidate(metadata)
    return candidate.strip() if isinstance(candidate, str) else candidate


def build_thumbnail_url(asset_id: UUID, version_id: UUID, metadata: dict[str, Any] | None) -> str | None:
    """Return a URL suitable for exposing a thumbnail to external clients."""

    candidate = _extract_thumbnail_candidate(metadata)
    if not candidate:
        return None

    normalized = candidate.strip()
    if normalized.startswith(_HTTP_PREFIXES):
        return normalized

    return f"/assets/{asset_id}/versions/{version_id}/thumbnail"


def resolve_thumbnail_path(metadata: dict[str, Any] | None) -> Path | None:
    """Resolve the filesystem path of a thumbnail, if present and accessible."""

    candidate = _extract_thumbnail_candidate(metadata)
    if not candidate or candidate.startswith(_HTTP_PREFIXES):
        return None

    path_obj = Path(candidate).expanduser()
    try:
        resolved = path_obj.resolve(strict=True)
    except FileNotFoundError:
        return None

    if not resolved.is_file():
        return None

    return resolved
