# syntax=docker/dockerfile:1
FROM python:3.11-slim

ENV PATH="/root/.local/bin:$PATH" \
    UV_LINK_MODE=copy \
    VIRTUAL_ENV=/app/.venv
ENV PATH="$VIRTUAL_ENV/bin:$PATH"

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential curl \
    && rm -rf /var/lib/apt/lists/*

RUN curl -LsSf https://astral.sh/uv/install.sh | sh

WORKDIR /app

COPY pyproject.toml README.md ./

RUN uv sync --no-dev

COPY . .
RUN chmod +x scripts/start.sh

ENTRYPOINT ["/bin/bash", "/app/scripts/start.sh"]
