#!/usr/bin/env bash
# Source from the project root. Everything installed here stays local.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
mkdir -p .local/{cache,user,downloads,bin,logs}
export PATH="$ROOT/.local/node/bin:$ROOT/.local/bin:$HOME/.local/bin:$PATH"
export ACRYBIT_HOME="${ACRYBIT_HOME:-$ROOT/.local/user}"
export ACRYBIT_PYTHON="$ROOT/.venv/bin/python"
export ELECTRON_CACHE="$ROOT/.local/cache/electron"
export electron_config_cache="$ELECTRON_CACHE"
export npm_config_cache="$ROOT/.local/cache/npm"
export UV_HTTP_TIMEOUT=300 UV_HTTP_RETRIES=5
export PYTHONPATH="$ROOT"
mkdir -p "$ACRYBIT_HOME"

require_tools(){
  if ! command -v uv >/dev/null; then
    echo '本机缺少 uv，正在项目内安装…'
    python3 -m venv .local/uv-helper
    .local/uv-helper/bin/python -m pip install --disable-pip-version-check uv==0.13.12
    ln -sf "$ROOT/.local/uv-helper/bin/uv" .local/bin/uv
  fi
  if ! (command -v node >/dev/null && command -v npm >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0:1)'); then
    echo '正在准备本地 Node.js 26 LTS…'
    local filename="node-v26.15.0-linux-x64.tar.xz"
    test "$(uname -sm)" = "Linux x86_64" || { echo "请先安装 Node 24+ 与 npm"; return 1; }
    local digest="8cca2e7a67e8e7d21ba7929638b18c5ad1c77a3229c1105b687dd1522b7c3fc6  .local/downloads/$filename"
    if ! echo "$digest" | sha256sum -c --status - 2>/dev/null; then
      curl --proto '=https' -fLsS --retry 5 --retry-all-errors "https://nodejs.org/dist/v26.15.0/$filename" -o ".local/downloads/$filename"
      echo "$digest" | sha256sum -c -
    fi
    mkdir -p .local/node
    tar -xJf ".local/downloads/$filename" -C .local/node --strip-components 1
    hash -r
  fi
}

prepare_runtime(){
  require_tools
  local lock
  lock="$(sha256sum pyproject.toml uv.lock)"
  if [[ ! -x .venv/bin/uvicorn || ! -f .local/python.stamp || "$(cat .local/python.stamp)" != "$lock" ]];then
    uv sync --frozen --no-dev --inexact
    echo "$lock" > .local/python.stamp
  fi
  lock="$(sha256sum frontend/package{,-lock}.json)"
  if [[ ! -x frontend/node_modules/.bin/vite || ! -f .local/node.stamp || "$(cat .local/node.stamp)" != "$lock" ]];then
    (cd frontend && npm ci --ignore-scripts --no-fund --no-audit)
    echo "$lock" > .local/node.stamp
  fi
  if [[ "${1:-desktop}" == desktop && ! -x frontend/node_modules/electron/dist/electron ]];then
    (cd frontend && node node_modules/electron/install.js)
  fi
  local entry=frontend/dist/index.html
  if [[ ! -f $entry || .local/node.stamp -nt $entry || .local/sdk/source.json -nt $entry || tools/device_simulator/waveshare.json -nt $entry || configs/vision.json -nt $entry || configs/cubism.json -nt $entry || THIRD_PARTY_NOTICES.md -nt $entry || characters/acry/behavior.json -nt $entry || -n "$(find frontend/{src,public,scripts,index.html,review.html,studio.html,vite.config.ts} -type f -newer "$entry" -print -quit 2>/dev/null)" ]];then
    (cd frontend && npm run build)
  fi
}
