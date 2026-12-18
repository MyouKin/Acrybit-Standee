#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/scripts/env.sh"
unset ACRYBIT_OPEN_P4  # Only an explicit start --p4 should open the simulator.
case "${1:-}" in
  -h|--help)
    cat <<'EOF'
./start.sh [--port 端口] [--web]  前台运行桌面或仅在本机浏览器运行
./start.sh start [--local]        后台运行，自动连接已绑定的 P4 实机，可选预加载本机模型
./start.sh start --p4             本次改用 P4 模拟器
./start.sh status                 查询本目录的后台实例与模型状态
./start.sh stop                   退出该后台实例及其自管服务
EOF
    exit 0 ;;
  status|stop) exec python3 -m scripts.stand "$@" ;;
  start)
    if [[ "${2:-}" == --help || "${2:-}" == -h ]]; then
      exec python3 -m scripts.stand "$@"
    fi
    prepare_runtime
    exec .venv/bin/python -m scripts.stand "$@"
    ;;
esac
prepare_runtime
exec .venv/bin/python -m backend.launch "$@"
