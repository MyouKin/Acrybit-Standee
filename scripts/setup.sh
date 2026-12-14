#!/usr/bin/env bash
# Optional components. Never download the proprietary SDK without an explicit flag.
set -euo pipefail
source "$(dirname "$0")/env.sh"

usage(){
  cat <<'HELP'
用法  ./scripts/setup.sh [组件...]
  无选项      仅准备桌面运行环境，不打开窗口
  --speech    中文和日文朗读、Whisper tiny 本地语音输入
  --small     安装 Whisper small（中日文）
  --sense     安装 SenseVoice（中文优先）
  --tracker   前摄 Face Landmarker
  --demo --accept-licenses   已阅读并同意官方许可，安装 Cubism Web R5、Mao、Hiyori
  --binder    已有 See-through PSD 或 PNG 分件时只安装绑定工具，无需下载 GPU 拆层模型
  --creator   安装独立的角色制作环境与 NF4 权重，建议预留 25 GiB 磁盘
  --embedded  可选 EL2D Lite 源码、主机端 C 编译和测试
  --launcher  在工程内生成 Acrybit.desktop 快捷方式
  --help      显示此帮助
HELP
}
demo=0; accept=0; creator=0; binder=0; embedded=0; speech=0; launcher=0; whisper=0; voice=0
assets=()
while (( $# )); do
  case "$1" in
    --speech) speech=1; voice=1; whisper=1; assets+=(zh tiny) ;;
    --small) whisper=1; assets+=(small) ;;
    --sense) voice=1; assets+=(sensevoice) ;;
    --tracker) assets+=(face) ;;
    --demo) demo=1 ;;
    --accept-licenses) accept=1 ;;
    --creator) creator=1 ;;
    --binder) binder=1 ;;
    --embedded) embedded=1 ;;
    --launcher) launcher=1 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done
if (( demo && !accept )); then
  echo '请先查看并接受 README 中的 Live2D SDK 和素材许可，然后显式提供 --accept-licenses。' >&2
  exit 2
fi

if [[ "${ACRYBIT_IN_APP:-0}" == 1 ]]; then require_tools; else prepare_runtime; fi
if (( demo )); then
  .venv/bin/python scripts/setup_demo_models.py --accept-licenses
  if [[ "${ACRYBIT_IN_APP:-0}" == 1 ]]; then
    (cd frontend && node scripts/build-sdk.mjs)
  else
    (cd frontend && npm run build)
  fi
fi
groups=()
if (( voice )); then groups+=(--group voice); fi
if (( whisper )); then groups+=(--group asr); fi
if (( speech )); then groups+=(--group ja); fi
if (( ${#groups[@]} )); then
  uv sync --frozen --no-dev --inexact "${groups[@]}"
fi
if (( ${#assets[@]} )); then
  .venv/bin/python scripts/setup_extras.py "${assets[@]}"
fi
if (( creator )); then
  .venv/bin/python tools/character_creator/setup.py
elif (( binder )); then
  .venv/bin/python tools/character_creator/setup.py --binder-only
fi
if (( embedded )); then
  .venv/bin/python scripts/setup_embedded.py
fi
if (( launcher )); then
  .venv/bin/python scripts/launcher.py
fi
echo "Acrybit 已就绪。运行 ./start.sh 打开立牌。"
