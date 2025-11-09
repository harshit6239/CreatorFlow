"""Database utilities."""

from __future__ import annotations

import os
from collections.abc import AsyncIterator

from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import Session, sessionmaker


DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+asyncpg://postgres:dev@db:5432/creatorflow",
)

async_engine: AsyncEngine = create_async_engine(DATABASE_URL, echo=False)
async_session_factory = async_sessionmaker(async_engine, expire_on_commit=False)


def _build_sync_engine() -> Engine:
    """Construct a synchronous engine that mirrors the async configuration."""

    url = make_url(DATABASE_URL)
    if "+asyncpg" in url.drivername:
        driver = url.drivername.replace("+asyncpg", "+psycopg")
    else:
        driver = "postgresql+psycopg"

    sync_url = url.set(drivername=driver)
    return create_engine(sync_url, future=True)


sync_engine: Engine = _build_sync_engine()
sync_session_factory = sessionmaker(sync_engine, expire_on_commit=False, future=True)


async def get_session() -> AsyncIterator[AsyncSession]:
    """Yield an async SQLAlchemy session."""

    async with async_session_factory() as session:
        yield session


def get_sync_session() -> Session:
    """Return a synchronous SQLAlchemy session.

    Caller is responsible for closing the session.
    """

    return sync_session_factory()
