#!/usr/bin/env bash
# One-time setup: Python venv + backend deps + models, and frontend packages.
#   ./scripts/setup.sh           (macOS / CPU)
#   ./scripts/setup.sh --cuda    (Linux + NVIDIA GPU, e.g. RTX 4090)
set -euo pipefail
cd "$(dirname "$0")/.."
CUDA=0; OPT=0
for a in "$@"; do
  case "$a" in
    --cuda) CUDA=1 ;;
    --optional) OPT=1 ;;
  esac
done

PY=${PYTHON:-python3}
if [ ! -d backend/.venv ]; then
  if command -v uv >/dev/null; then uv venv --python 3.12 backend/.venv; else "$PY" -m venv backend/.venv; fi
fi
VPY=backend/.venv/bin/python
pipi() { if command -v uv >/dev/null; then uv pip install --python "$VPY" "$@"; else "$VPY" -m pip install "$@"; fi; }

if [ "$CUDA" = 1 ]; then
  pipi torch torchvision --index-url "https://download.pytorch.org/whl/${TORCH_CUDA:-cu126}"
else
  pipi torch torchvision
fi
pipi -r backend/requirements-dev.txt
[ "$OPT" = 1 ] && pipi -r backend/requirements-optional.txt

DL=()
[ "$CUDA" = 1 ] && DL+=(--cuda)
[ "$OPT" = 1 ] && DL+=(--whisper)
"$VPY" scripts/download_models.py ${DL[@]+"${DL[@]}"}

(cd frontend && npm install && npm run assets)
[ -f .env ] || cp .env.example .env
echo
echo "Setup complete. Add ANTHROPIC_API_KEY to reality-studio/.env (optional), then run ./start.sh"
