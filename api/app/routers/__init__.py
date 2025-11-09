from .health import router as health_router
from .pipelines import router as pipelines_router
from .search import router as search_router
from .projects import router as projects_router
from .runs import router as runs_router
from .assets import router as assets_router
from .figma import router as figma_router
from .tasks import router as tasks_router

__all__ = [
	"health_router",
	"projects_router",
	"pipelines_router",
	"assets_router",
	"search_router",
	"runs_router",
	"figma_router",
	"tasks_router",
]
