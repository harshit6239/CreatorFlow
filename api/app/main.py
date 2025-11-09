import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import (
	assets_router,
	figma_router,
	health_router,
	pipelines_router,
	projects_router,
	runs_router,
	search_router,
	tasks_router,
)

def _get_allowed_origins() -> list[str]:
	raw = os.getenv("CORS_ALLOW_ORIGINS")
	if not raw:
		return ["*"]
	return [origin.strip() for origin in raw.split(",") if origin.strip()]


app = FastAPI(title="CreatorFlow API")
app.add_middleware(
	CORSMiddleware,
	allow_origins=_get_allowed_origins(),
	allow_credentials=True,
	allow_methods=["*"],
	allow_headers=["*"],
)
app.include_router(health_router)
app.include_router(projects_router)
app.include_router(pipelines_router)
app.include_router(runs_router)
app.include_router(assets_router)
app.include_router(search_router)
app.include_router(figma_router)
app.include_router(tasks_router)

