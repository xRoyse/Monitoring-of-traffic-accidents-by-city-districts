#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if command -v podman >/dev/null && podman info >/dev/null 2>&1; then
  runtime=podman
elif command -v docker >/dev/null && docker info >/dev/null 2>&1; then
  runtime=docker
else
  echo 'Нужен работающий Docker или Podman.' >&2
  exit 1
fi
if ! "$runtime" container inspect cit-practice-db >/dev/null 2>&1; then
  "$runtime" run -d --name cit-practice-db -e POSTGRES_USER=cit -e POSTGRES_PASSWORD="${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD}" -e POSTGRES_DB=cit -p 127.0.0.1:55432:5432 -v cit-practice-pgdata:/var/lib/postgresql/data docker.io/postgis/postgis:17-3.7
else
  "$runtime" start cit-practice-db >/dev/null
fi
for attempt in {1..30}; do
  if "$runtime" exec cit-practice-db pg_isready -U cit -d cit >/dev/null 2>&1; then break; fi
  sleep 1
done
cd backend
uv sync --frozen
uv run alembic upgrade head
uv run python -m app.cli seed
if ! uv run python -c "from sqlalchemy import select; from app.db import SessionLocal; from app.models import User; s=SessionLocal(); exit(0 if s.scalar(select(User).where(User.role=='admin')) else 1)"; then
  uv run python -m app.cli create-admin
fi
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-proxy-headers &
api_pid=$!
trap 'kill "$api_pid" 2>/dev/null || true' EXIT INT TERM
cd ../frontend
if [ ! -d node_modules ]; then npm ci --no-audit --no-fund; fi
npm run dev
