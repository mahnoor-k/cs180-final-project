#!/usr/bin/env bash
# Start Reality Studio.
#   ./start.sh         dev mode: FastAPI backend (:8765) + Vite dev server (:5180, hot reload)
#   ./start.sh --prod  build the frontend once and serve everything from the backend on :8765
set -euo pipefail
cd "$(dirname "$0")"
VPY=backend/.venv/bin/python
[ -x "$VPY" ] || { echo "Run ./scripts/setup.sh first"; exit 1; }
[ -d frontend/node_modules ] || { echo "Run ./scripts/setup.sh first"; exit 1; }

if [ "${1:-}" = "--prod" ]; then
  (cd frontend && npm run build)
  echo "Reality Studio → http://127.0.0.1:${RS_PORT:-8765}"
  cd backend && exec .venv/bin/python -m app.main
fi

(cd backend && exec .venv/bin/python -m app.main) &
BACK=$!
trap 'kill $BACK 2>/dev/null || true' EXIT INT TERM
echo "Waiting for the backend (models load once, ~10-30 s)…"
for _ in $(seq 1 120); do
  curl -fs "http://127.0.0.1:${RS_PORT:-8765}/api/health" >/dev/null 2>&1 && break
  kill -0 $BACK 2>/dev/null || { echo "Backend exited; see output above"; exit 1; }
  sleep 1
done
echo "Reality Studio → http://localhost:5180"
cd frontend && npm run dev
