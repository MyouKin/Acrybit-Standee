#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/scripts/env.sh"
unset ACRYBIT_OPEN_P4  # Only an explicit start --p4 skips the paired USB device.
case "${1:-}" in
  -h|--help)
    cat <<'EOF'
./start.sh [--port 端口] [--web]  前台打开工作室，--web 使用本机浏览器
./start.sh pwa                    本机独立 PWA 预览 http://127.0.0.1:8811
./start.sh start [--local]        后台打开工作室，自动连接已绑定的 P4，可选预加载本机模型
./start.sh start --p4             仅在工作室预览 P4，本次跳过 USB 实机连接
./start.sh status                 查询本目录的后台实例与模型状态
./start.sh stop                   退出该后台实例及其自管服务
./start.sh screen off|on|status   桌面停止后控制或查询已绑定 P4 的面板与背光
./start.sh screen fps             桌面停止后用 3 秒测量 P4 刷屏和后摄帧率，不唤醒屏幕
EOF
    exit 0 ;;
  pwa)
    shift
    require_tools
    exec python3 scripts/desktop.py serve-pwa "$@"
    ;;
  status|stop) exec python3 -m scripts.stand "$@" ;;
  screen) shift; exec .venv/bin/python -m backend.protocol.serial_p4 --screen "$@" ;;
  start)
    if [[ "${2:-}" == --help || "${2:-}" == -h ]]; then
      exec python3 -m scripts.stand "$@"
    fi
    prepare_runtime
    exec .venv/bin/python -m scripts.stand "$@"
    ;;
esac
if [[ " $* " == *" --web "* ]]; then prepare_runtime web; else prepare_runtime; fi
exec .venv/bin/python -m backend.launch "$@"
