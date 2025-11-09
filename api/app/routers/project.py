from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.db import SessionLocal
from app.models.project import Project

router = APIRouter(prefix="/projects")

async def get_db():
    async with SessionLocal() as s:
        yield s

@router.post("")
async def create_project(data: dict, db: AsyncSession = Depends(get_db)):
    p = Project(name=data["name"], root_path=data["root_path"])
    db.add(p)
    await db.commit()
    await db.refresh(p)
    return p

@router.get("")
async def list_projects(db: AsyncSession = Depends(get_db)):
    res = await db.execute("SELECT id, name, root_path, created_at FROM projects")
    return res.mappings().all()
