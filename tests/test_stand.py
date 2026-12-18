"""Isolated CLI, real loopback API, synthetic Electron and LocalEngine only."""

import os
import shutil
import subprocess
import sys

import pytest

from backend.config import ROOT, Provider, SettingsUpdate
from backend.storage.store import Store

pytestmark = pytest.mark.skipif(not sys.platform.startswith("linux"), reason="Linux abstract sockets")


@pytest.fixture
def desktop(tmp_path):
    root = tmp_path / "checkout"
    for name in ("scripts/stand.py", "backend/config.py", "backend/main.py", "configs/portrait.md"):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, root / name)
    (root / "backend/__init__.py").write_text(f"__path__.append({str(ROOT / 'backend')!r})")
    (root / "tools/device_simulator").mkdir(parents=True)
    shutil.copytree(ROOT / "characters/acry", root / "characters/acry")
    home = tmp_path / "profile"
    home.mkdir()
    with (root / "backend/main.py").open("a") as file:
        file.write("""
class LocalEngine:
    running = offload = False
    async def ensure(self, model, context, *, cpu_only):
        (HOME / 'preload').write_text(f'{model} {context} {cpu_only}')
        if model == 'pending':
            await asyncio.Event().wait()
        if model == 'unavailable':
            raise RuntimeError('private-llama-error')
        self.running = True
        return 'http://test.invalid', 'private-session-key'

    async def close(self):
        (HOME / 'model-closed').touch()
""")
    binary = root / "frontend/node_modules/electron/dist/electron"
    binary.parent.mkdir(parents=True)
    binary.write_text("""#!/usr/bin/env python3
import os, signal
from pathlib import Path
home = Path(os.environ["ACRYBIT_HOME"])
assert os.environ["ACRYBIT_SESSION"]
print("private-electron-log", flush=True)
if (home / "fail-desktop").exists():
    raise SystemExit(1)
signal.signal(signal.SIGTERM, lambda *_: exit(0))
(home / "desktop").write_text(os.environ.get("ACRYBIT_OPEN_P4", "off"))
try:
    signal.pause()
finally:
    (home / "desktop-closed").touch()
""")
    binary.chmod(0o700)

    def command(*args, profile=home, code=0):
        env = dict(
            os.environ,
            PYTHONPATH=str(root),
            HOME=str(tmp_path),
            ACRYBIT_HOME=str(profile),
            ACRYBIT_OPEN_P4="1",
            OPENBLAS_NUM_THREADS="1",
        )
        p = subprocess.run(
            [sys.executable, "-m", "scripts.stand", *args],
            cwd=root,
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        assert "private-" not in p.stdout + p.stderr
        assert p.returncode == code, (p.stdout, p.stderr)
        return p.stdout

    try:
        yield command, home
    finally:
        command("stop")


def configure(home, model):
    store = Store(home)
    cfg = SettingsUpdate(
        selected="acry",
        llm=Provider(provider="local", model=model, context=4096, cpu_only=True),
        llm_key="private-db-secret",
    )
    store.configure(cfg)
    store.close()
    return cfg.llm


def test_scoped_start_status_stop(desktop):
    command, home = desktop
    llm = configure(home, "example")
    assert "后台未运行" in command("status")
    assert "已加载 CPU" in command("start", "--local", "--p4")
    assert (home / "desktop").read_text() == "1"
    assert (home / "preload").read_text() == "example 4096 True"
    assert "已有后台实例" in command("start", code=1)
    assert "后台未运行" in command("stop", profile=home.parent / "other")
    assert "P4" in command("status")
    assert "后台已停止" in command("stop")
    assert (home / "model-closed").exists() and (home / "desktop-closed").exists()
    store = Store(home)
    assert store.preferences().llm == llm
    assert store.secret("llm", llm) == "private-db-secret"
    store.close()
    assert "后台未运行" in command("stop")


def test_preload_opt_in_only(desktop):
    command, home = desktop
    assert "请先" in command("start", "--local", code=1)
    assert not (home / "desktop").exists()
    configure(home, "example")
    assert "未加载" in command("start")
    assert not (home / "preload").exists()
    assert (home / "desktop").read_text() == "off"


def test_immediate_desktop_failure_releases_control_socket(desktop):
    command, home = desktop
    (home / "fail-desktop").touch()
    assert "启动失败" in command("start", code=1)
    assert "后台未运行" in command("status")


@pytest.mark.parametrize("model,status", [("pending", "正在加载"), ("unavailable", "预加载失败")])
def test_stop_during_preload_and_failure(desktop, model, status):
    command, home = desktop
    configure(home, model)
    assert status in command("start", "--local")
    assert "后台已停止" in command("stop")
    assert (home / "model-closed").exists()
