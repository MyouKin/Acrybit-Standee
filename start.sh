#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/scripts/env.sh"
prepare_runtime
exec .venv/bin/python -m backend.launch "$@"
