dev: ; docker compose -f infra/docker-compose.yml up --build
web: ; cd web && npm run dev
agent: ; cd agent && npm run start
api: ; cd api && uvicorn app.main:app --reload --port 8000
