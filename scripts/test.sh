#!/usr/bin/env bash
set -euo pipefail
unset DISPLAY WAYLAND_DISPLAY
source "$(dirname "$0")/env.sh"
prepare_runtime
uv sync --frozen --inexact --group dev
.venv/bin/python -m pytest -q
(cd frontend && npm run check && npm test && node --import tsx tests/native-mix.mjs)
