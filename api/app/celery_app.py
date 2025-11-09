from __future__ import annotations

import hashlib
import logging
import os
import traceback
from datetime import datetime, timezone
from typing import Any, Iterable
from uuid import UUID

from celery import Celery
import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_sync_session
from app.models import Asset, Pipeline, Run, Version

logger = logging.getLogger(__name__)

CELERY_BROKER_URL = os.getenv("CELERY_BROKER_URL", "redis://redis:6379/0")
CELERY_RESULT_BACKEND = os.getenv("CELERY_RESULT_BACKEND", CELERY_BROKER_URL)
AGENT_BASE_URL = os.getenv("CREATORFLOW_AGENT_URL", "http://localhost:19191")

celery_app = Celery(
    "creatorflow",
    broker=CELERY_BROKER_URL,
    backend=CELERY_RESULT_BACKEND,
)


def _extend_logs(existing: str | None, messages: Iterable[str]) -> str:
    buffer = list(existing.splitlines()) if existing else []
    buffer.extend(messages)
    return "\n".join(buffer)


def _append_run_logs(session: Session, run: Run, *messages: str) -> None:
    entries = [message for message in messages if message]
    if not entries:
        return

    run.logs = _extend_logs(run.logs, entries)
    session.commit()


def _execute_run(run_id: UUID) -> None:
    with get_sync_session() as session:
        _process_run(session, run_id)


def _process_run(session: Session, run_id: UUID) -> None:
    run: Run | None = session.get(Run, run_id)
    if not run:
        logger.warning("Run %s not found", run_id)
        return

    pipeline: Pipeline | None = run.pipeline
    if not pipeline:
        logger.warning("Pipeline missing for run %s", run_id)
        run.status = "failed"
        run.logs = _extend_logs(run.logs, ["pipeline missing"])
        run.finished_at = datetime.now(timezone.utc)
        session.commit()
        return

    run.status = "running"
    session.commit()
    _append_run_logs(session, run, "started")

    steps = pipeline.steps_json or []

    try:
        for step in steps:
            step_type = step.get("type") if isinstance(step, dict) else None
            _append_run_logs(
                session, run, f"step:{(step_type or 'unknown')} queued"
            )
            _execute_pipeline_step(session, run, pipeline, step)

        run.status = "success"
        run.finished_at = datetime.now(timezone.utc)
        _append_run_logs(session, run, "completed")
    except Exception as error:  # noqa: BLE001 - propagate after logging
        session.rollback()
        raise error


def _execute_pipeline_step(
    session: Session,
    run: Run,
    pipeline: Pipeline,
    step: Any,
) -> None:
    if not isinstance(step, dict):
        _append_run_logs(session, run, "step:unknown skipped (invalid configuration)")
        return

    step_type = step.get("type")

    if step_type == "render_blend":
        _execute_render_blend_step(session, run, pipeline, step)
    else:
        _append_run_logs(
            session,
            run,
            f"step:{step_type or 'unknown'} skipped (unsupported)",
        )


def _execute_render_blend_step(
    session: Session,
    run: Run,
    pipeline: Pipeline,
    step: dict[str, Any],
) -> None:
    _append_run_logs(session, run, "step:render_blend started")

    payload = run.payload_json or {}
    step_config = step.get("config") if isinstance(step.get("config"), dict) else {}
    payload_config = (
        payload.get("config") if isinstance(payload.get("config"), dict) else {}
    )

    asset_path = (
        step.get("path")
        or step_config.get("path")
        or payload.get("path")
        or payload_config.get("path")
    )
    if not asset_path:
        raise ValueError("render_blend step requires a path")

    preset_value = (
        step.get("preset")
        or step_config.get("preset")
        or payload.get("preset")
        or payload_config.get("preset")
    )

    runtime_options: dict[str, Any] = {
        key: value
        for key, value in step_config.items()
        if key not in {"path", "preset"}
    }
    runtime_options.update(
        {
            key: value
            for key, value in payload_config.items()
            if key not in {"path", "preset"}
        }
    )

    agent_payload: dict[str, Any] = runtime_options
    agent_payload["path"] = asset_path
    if preset_value:
        agent_payload["preset"] = preset_value

    try:
        response = _call_agent_render(agent_payload)
    except Exception as exc:
        _append_run_logs(
            session,
            run,
            f"step:render_blend error: {exc}",
        )
        raise

    stdout_text = response.get("stdout") or ""
    stderr_text = response.get("stderr") or ""

    if stdout_text:
        stdout_lines = [line for line in stdout_text.splitlines() if line.strip()]
        if stdout_lines:
            _append_run_logs(
                session,
                run,
                *[f"render_blend stdout: {line}" for line in stdout_lines]
            )

    if stderr_text:
        stderr_lines = [line for line in stderr_text.splitlines() if line.strip()]
        if stderr_lines:
            _append_run_logs(
                session,
                run,
                *[f"render_blend stderr: {line}" for line in stderr_lines]
            )

    asset = _get_or_create_asset(session, pipeline.project_id, asset_path)
    thumbnail_path = response.get("thumbnail_path") or response.get(
        "thumb_path"
    )
    metadata = {
        "type": "render_blend",
        "preset": preset_value,
        "thumb": thumbnail_path,
        "render_dir": response.get("render_dir"),
        "source_path": asset_path,
        "stdout": stdout_text or None,
        "stderr": stderr_text or None,
    }
    if thumbnail_path:
        metadata["thumb_path"] = thumbnail_path
    source_frame_path = response.get("source_frame_path")
    if source_frame_path:
        metadata["source_frame_path"] = source_frame_path

    version = _create_version_record(
        session,
        asset,
        metadata,
    )

    index_candidate = _resolve_index_target(metadata)
    if index_candidate:
        _append_run_logs(session, run, "index:started")
        indexed = _index_version_media(
            session,
            run,
            asset,
            version,
            index_candidate,
        )
        if indexed is not None:
            _append_run_logs(
                session,
                run,
                f"index:completed ({indexed.get('count', 0)} vectors)",
            )
        else:
            _append_run_logs(session, run, "index:failed (see logs)")
    else:
        _append_run_logs(session, run, "index:skipped (no render output path)")

    _append_run_logs(session, run, "step:render_blend completed")


def _call_agent_render(payload: dict[str, Any]) -> dict[str, Any]:
    url = f"{AGENT_BASE_URL.rstrip('/')}/agent/render"
    try:
        with httpx.Client(timeout=120.0) as client:
            response = client.post(url, json=payload)
            response.raise_for_status()
            return response.json()
    except httpx.HTTPStatusError as exc:
        error_detail: str | None = None
        if exc.response is not None:
            content_type = exc.response.headers.get("Content-Type", "")
            try:
                if "application/json" in content_type.lower():
                    data = exc.response.json()
                    if isinstance(data, dict):
                        detail = data.get("detail") or data.get("error")
                        if isinstance(detail, (str, int, float)):
                            error_detail = str(detail)
                else:
                    text = exc.response.text
                    if text:
                        error_detail = text.strip()
            except Exception:  # pragma: no cover - defensive parsing
                error_detail = None

        message = (
            f"agent render returned HTTP {exc.response.status_code}"
            if exc.response is not None
            else "agent render request failed"
        )
        if error_detail:
            message = f"{message}: {error_detail}"
        raise RuntimeError(message) from exc
    except httpx.HTTPError as exc:  # pragma: no cover - network failure
        raise RuntimeError(f"agent render request failed: {exc}") from exc


def _call_agent_index(payload: dict[str, Any]) -> dict[str, Any]:
    url = f"{AGENT_BASE_URL.rstrip('/')}/agent/index"
    try:
        with httpx.Client(timeout=120.0) as client:
            response = client.post(url, json=payload)
            response.raise_for_status()
            return response.json()
    except httpx.HTTPError as exc:  # pragma: no cover - network failure
        raise RuntimeError(f"agent index request failed: {exc}") from exc


def _hash_identifier(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _get_or_create_asset(
    session: Session, project_id: UUID, asset_path: str
) -> Asset:
    stmt = select(Asset).where(
        Asset.project_id == project_id,
        Asset.path == asset_path,
    )
    asset = session.execute(stmt).scalar_one_or_none()

    asset_hash = _hash_identifier(asset_path)

    if asset:
        asset.hash = asset_hash
        session.flush()
        return asset

    asset = Asset(
        project_id=project_id,
        path=asset_path,
        media_type="application/x-blender",
        hash=asset_hash,
    )
    session.add(asset)
    session.flush()
    return asset


def _create_version_record(
    session: Session,
    asset: Asset,
    metadata: dict[str, Any],
) -> Version:
    existing_versions = session.scalar(
        select(func.count()).select_from(Version).where(Version.asset_id == asset.id)
    ) or 0

    now = datetime.now(timezone.utc)
    tag = f"{now.strftime('%Y%m%d_%H%M')}_v{existing_versions + 1}"

    version = Version(
        asset_id=asset.id,
        tag=tag,
        metadata_json={key: value for key, value in metadata.items() if value is not None},
    )
    session.add(version)
    session.flush()
    return version


def _resolve_index_target(metadata: dict[str, Any]) -> str | None:
    candidates: list[Any] = [
        metadata.get("source_frame_path"),
        metadata.get("thumb"),
        metadata.get("thumb_path"),
    ]
    for candidate in candidates:
        if isinstance(candidate, str) and candidate.strip():
            return candidate
    return None


def _index_version_media(
    session: Session,
    run: Run,
    asset: Asset,
    version: Version,
    file_path: str,
) -> dict[str, Any] | None:
    payload = {
        "path": file_path,
        "asset_id": str(asset.id),
        "version_id": str(version.id),
    }

    try:
        response = _call_agent_index(payload)
    except Exception as exc:  # noqa: BLE001 - logging handled here
        _append_run_logs(session, run, f"index:error: {exc}")
        logger.exception(
            "Failed to index render output for version %s", version.id
        )
        return None

    metadata = dict(version.metadata_json or {})
    vector_ids = response.get("vector_ids")
    vector_count = response.get("count")
    media_type = response.get("media_type")

    metadata.update(
        {
            "indexed_at": datetime.now(timezone.utc).isoformat(),
            "index_vector_ids": vector_ids,
            "index_vector_count": vector_count,
            "index_media_type": media_type,
        }
    )

    color_metrics = response.get("color_metrics")
    if isinstance(color_metrics, dict):
        metadata["color_metrics"] = color_metrics

    flags = response.get("flags")
    if isinstance(flags, dict):
        existing_flags = metadata.get("flags")
        merged_flags: dict[str, Any] = {}
        if isinstance(existing_flags, dict):
            merged_flags.update(existing_flags)
        for key, value in flags.items():
            merged_flags[str(key)] = bool(value)
        metadata["flags"] = merged_flags

    version.metadata_json = {
        key: value for key, value in metadata.items() if value is not None
    }
    session.flush()

    return response


def _mark_run_failed(run_id: UUID, error_log: str) -> None:
    with get_sync_session() as session:
        run = session.get(Run, run_id)
        if not run:
            logger.warning("Run %s missing while marking failure", run_id)
            return

        run.status = "failed"
        run.logs = _extend_logs(run.logs, ["error", error_log])
        run.finished_at = datetime.now(timezone.utc)
        session.commit()


@celery_app.task(name="execute_run")
def execute_run(run_id: str) -> None:
    try:
        run_uuid = UUID(run_id)
    except ValueError:
        logger.error("Invalid run id received: %s", run_id)
        return

    try:
        _execute_run(run_uuid)
    except Exception as exc:  # pragma: no cover - defensive logging
        logger.exception("Unhandled error while executing run %s", run_id)
        error_trace = traceback.format_exc()
        try:
            _mark_run_failed(run_uuid, error_trace)
        except Exception:  # pragma: no cover - defensive logging
            logger.exception(
                "Failed to mark run %s as failed after error", run_id
            )
        raise exc
