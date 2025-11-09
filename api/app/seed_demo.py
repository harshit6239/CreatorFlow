"""Seed the database with a demo project and example assets."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_sync_session
from app.models import Asset, Project, Version

SAMPLES_DIR = Path(__file__).resolve().parents[2] / "samples"
SAMPLES_BOOTSTRAP = SAMPLES_DIR / "create_samples.py"
PROJECT_NAME = "CreatorFlow Demo"
AGENT_BASE_URL = os.getenv("CREATORFLOW_AGENT_URL", "http://localhost:19191")
LOGGER = logging.getLogger("seed_demo")


@dataclass(frozen=True)
class SeedAsset:
    filename: str
    media_type: str
    tag: str

    def metadata(self) -> dict[str, Any]:
        file_path = (SAMPLES_DIR / self.filename).resolve()
        base_metadata: dict[str, Any] = {
            "source_path": str(file_path),
            "label": self.filename,
            "origin": "demo-seed",
        }
        if self.media_type.startswith("image/"):
            base_metadata.update(
                {
                    "thumb_path": str(file_path),
                    "source_frame_path": str(file_path),
                }
            )
        return base_metadata


SEED_ASSETS: tuple[SeedAsset, ...] = (
    SeedAsset("demo-scene.blend", "application/x-blender", "demo-v1"),
    SeedAsset("palette-city.png", "image/png", "palette-v1"),
    SeedAsset("studio-lights.png", "image/png", "lights-v1"),
    SeedAsset("forest-trail.png", "image/png", "forest-v1"),
    SeedAsset("sunrise-overlook.png", "image/png", "sunrise-v1"),
    SeedAsset("noon-plaza.png", "image/png", "plaza-v1"),
    SeedAsset("motion-preview.mp4", "video/mp4", "motion-v1"),
)


def _ensure_samples_materialized() -> None:
    if not SAMPLES_DIR.exists():
        SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    if not all((SAMPLES_DIR / asset.filename).exists() for asset in SEED_ASSETS):
        LOGGER.info("Generating sample assets in %s", SAMPLES_DIR)
        if not SAMPLES_BOOTSTRAP.exists():
            raise FileNotFoundError(
                f"Sample generator not found at {SAMPLES_BOOTSTRAP}. Cannot create demo assets."
            )
        subprocess.run([sys.executable, str(SAMPLES_BOOTSTRAP)], check=True)


def _hash_identifier(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _ensure_project(session: Session) -> Project:
    stmt = select(Project).where(Project.name == PROJECT_NAME)
    project = session.execute(stmt).scalar_one_or_none()
    if project:
        project.root_path = str(SAMPLES_DIR)
        LOGGER.info("Using existing project %s (id=%s)", project.name, project.id)
        session.flush()
        return project

    project = Project(name=PROJECT_NAME, root_path=str(SAMPLES_DIR))
    session.add(project)
    session.flush()
    LOGGER.info("Created project %s (id=%s)", project.name, project.id)
    return project


def _ensure_asset(session: Session, project: Project, descriptor: SeedAsset) -> tuple[Asset, bool]:
    path_str = str((SAMPLES_DIR / descriptor.filename).resolve())
    stmt = select(Asset).where(Asset.project_id == project.id, Asset.path == path_str)
    asset = session.execute(stmt).scalar_one_or_none()
    asset_hash = _hash_identifier(path_str)

    created = False
    if asset is None:
        asset = Asset(
            project_id=project.id,
            path=path_str,
            media_type=descriptor.media_type,
            hash=asset_hash,
        )
        session.add(asset)
        created = True
        LOGGER.info("Created asset %s (id=%s)", descriptor.filename, asset.id)
    else:
        asset.media_type = descriptor.media_type
        asset.hash = asset_hash

    session.flush()
    return asset, created


def _ensure_version(session: Session, asset: Asset, descriptor: SeedAsset) -> tuple[Version, bool]:
    stmt = select(Version).where(Version.asset_id == asset.id, Version.tag == descriptor.tag)
    version = session.execute(stmt).scalar_one_or_none()
    metadata = descriptor.metadata()

    created = False
    if version is None:
        version = Version(asset_id=asset.id, tag=descriptor.tag, metadata_json=metadata)
        session.add(version)
        created = True
        LOGGER.info("Created version %s for asset %s", descriptor.tag, descriptor.filename)
    else:
        version.metadata_json.update(metadata)

    session.flush()
    return version, created


def _index_with_agent(asset: Asset, version: Version) -> dict[str, Any] | None:
    file_path = version.metadata_json.get("source_path")
    if not isinstance(file_path, str):
        return None

    payload = {
        "path": file_path,
        "asset_id": str(asset.id),
        "version_id": str(version.id),
    }
    try:
        response = httpx.post(
            f"{AGENT_BASE_URL.rstrip('/')}/agent/index",
            json=payload,
            timeout=120.0,
        )
        response.raise_for_status()
    except httpx.HTTPError as exc:
        LOGGER.warning("Agent indexing skipped for %s: %s", asset.path, exc)
        return None

    try:
        data = response.json()
    except json.JSONDecodeError as exc:
        LOGGER.warning("Agent response for %s was not valid JSON: %s", asset.path, exc)
        return None
    LOGGER.info("Indexed %s via agent", asset.path)
    return data


def _merge_index_metadata(version: Version, index_response: dict[str, Any]) -> None:
    if not index_response:
        return

    color_metrics = index_response.get("color_metrics")
    if isinstance(color_metrics, dict):
        version.metadata_json["color_metrics"] = color_metrics

    flags = index_response.get("flags")
    if isinstance(flags, dict):
        existing = version.metadata_json.get("flags")
        merged: dict[str, Any] = {}
        if isinstance(existing, dict):
            merged.update(existing)
        for key, value in flags.items():
            merged[str(key)] = bool(value)
        version.metadata_json["flags"] = merged


def seed() -> None:
    logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(message)s")
    _ensure_samples_materialized()
    session = get_sync_session()
    try:
        project = _ensure_project(session)
        for descriptor in SEED_ASSETS:
            asset, _ = _ensure_asset(session, project, descriptor)
            version, version_created = _ensure_version(session, asset, descriptor)

            index_response = _index_with_agent(asset, version) if version_created else None
            if index_response:
                _merge_index_metadata(version, index_response)

        session.commit()
    finally:
        session.close()


def main() -> None:
    seed()


if __name__ == "__main__":
    main()
