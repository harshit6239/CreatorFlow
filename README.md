# CreatorFlow

CreatorFlow is a full-stack AI workflow monorepo that bundles a Next.js dashboard, FastAPI backend, Electron desktop agent, and Python sidecar, all wired to run against a shared Docker-based infrastructure for experimentation and demos. JavaScript apps use npm workspaces while the Python services are managed with [uv](https://docs.astral.sh/uv/).

## Quick Start

```bash
# Install Node dependencies
npm install --prefix web
npm install --prefix agent

# Install Python dependencies (uses uv)
uv sync --project api
uv sync --project agent-py

# Launch local infrastructure (Postgres, Redis, API)
docker compose -f infra/docker-compose.yml up --build
```
