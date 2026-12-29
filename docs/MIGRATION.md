# Acrybit 私人迁移包

仅供原使用者在自己的 Linux x86_64 机器上恢复。包含私人角色、设定图、USB 设备标识、已接受许可的 Live2D 安装和工程，请勿公开、提交或发给他人。文件没有加密，推荐加密移动盘。不要运行他人提供的同名安装器。

## 一键恢复

将整个目录复制到另一台 Ubuntu 24.04 x86_64 机器。在文件夹中打开终端执行

```bash
bash Acrybit.run
```

目标机需有 Python 3、Git、Bash、GNU tar、可用的 Linux 图形桌面和 Electron 系统库，编译固件另需 CMake 等常规开发工具。建议预留 9 GiB 空间。无需 root。脚本校验同目录下的组件包，离线克隆随附的 Git 历史，重新建立虚拟环境和数据库，构建前端，在图形会话中启动桌面。不会烧录设备、安装驱动或加载推理模型。

默认目录是 `~/Acrybit-Standee`。如有同名目录会改用附带提交号的新目录。若新目录也存在，指定另一个尚不存在的目录。已有项目和数据不会被覆盖。固件工具链建议使用无空格的英文路径。

```bash
bash Acrybit.run --check
bash Acrybit.run --no-start "$HOME/Acrybit-Dev"
```

## 带哪些文件

- `Acrybit.run` 自含代码、角色包和已安装的 Cubism Web R5、Mao、Hiyori。单独复制此文件可联网重建基础桌面依赖。内置轻量 CPU 版 llama-server（AVX2），不含 GGUF。脚本本身不会请求模型或访问 GitHub。
- `desktop.tar.zst` 包含 Python 3.12、uv、Node、Electron、前端和测试依赖。带上它即可离线重建桌面。
- `binder.tar.zst` 是现有 PSD 的本地轻量绑定环境，配合 desktop 使用。未打包 GPU 拆层模型。
- `p4.tar.zst` 是 ESP-IDF 5.5.5、工具链、组件和仿真工具，配合 desktop 使用。没有出厂 Flash 或密钥备份。
- `Acrybit-Characters.zip` 是单独的立绘、运行模型、个人工程和设置副本。主包里已经包含同一份，正常恢复无需手工解压。直接查看时请显示隐藏目录。
- `SHA256SUMS` 用于完整目录的传输校验，可运行 `sha256sum -c SHA256SUMS`。缺少可选包时可用 `bash Acrybit.run --check` 核验带来的文件。

## 恢复后

在新项目目录运行 `./start.sh start`、`./start.sh status`、`./start.sh stop`。普通启动连接已绑定的同一块 P4，不自动开模拟器。另用 `./start.sh start --p4` 可显式启用模拟器。角色与已保存动作独立于推理模型。个人角色在 `.local/user/characters`，制作工程 ZIP 在 `.local/user/creation`，参考图和分层工程在 `.local/reference`，P4 静帧在 `.local/p4/stills`。现场几何参数会恢复，新电脑的摄像头 ID 会清空。不会迁移聊天记录、API 密钥、浏览器会话或 Git 凭据。Git 远端已指向原仓库，推送时用新电脑的凭据。

本地模型选择恢复为离线演示。下载 GGUF 到 `.local/models/` 后，在「工作室 → 对话」选择本机模型并重新查找、应用。需要自选推理后端时设置 `ACRYBIT_LLAMA_SERVER`。语音、跟踪与 AI 拆层可在组件页按需安装。不要在未配置模型前使用 `--local`。

按需在新终端里编译 P4 应用，以下命令不写入设备。

```bash
source scripts/p4-env.sh
cd firmware/waveshare_p4
idf.py -D ACRYBIT_STILLS="$P4_ROOT/stills" reconfigure
ninja -C build -j4 app
```

再次备份时在仓库根目录执行以下命令。Git 部分取本机 main 的已提交版本。备份程序和文档单独覆盖在随附版本上。提交其他开发改动后再备份。

```bash
source scripts/env.sh
.venv/bin/python -m scripts.migrate .local/exports/new-migration --light
```

省略 `--light` 可在本机工具链齐全时重建离线组件，需要 zstd。备份只读当前用户数据库，不会启动推理。
