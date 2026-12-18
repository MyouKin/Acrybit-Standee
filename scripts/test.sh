#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
prepare_runtime
uv sync --frozen --inexact --group dev
.venv/bin/python -m pytest -q
(cd frontend && npm run check && npm test && node --import tsx tests/native-mix.mjs)
if [[ "${1:-}" == --gui ]]; then
  .venv/bin/python tests/media.py
  ELECTRON_OVERRIDE_DIST_PATH="$(.venv/bin/python -m backend.electron)"
  export ELECTRON_OVERRIDE_DIST_PATH
  (cd frontend && npm run gui && node tests/catalog.mjs && node tests/windows.mjs && node tests/continuity.mjs && node tests/boards.mjs && node tests/mobile.mjs && node tests/lab.mjs)
fi
