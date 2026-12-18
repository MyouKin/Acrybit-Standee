"""Exercise launcher path selection with ordinary files and no elevated permissions."""

import errno
import stat
from types import SimpleNamespace

import pytest

from backend import electron


@pytest.mark.parametrize(
    "owner,mode,valid",
    [
        (0, stat.S_IFREG | 0o4755, True),
        (1000, stat.S_IFREG | 0o4755, False),
        (0, stat.S_IFREG | 0o755, False),
        (0, stat.S_IFREG | 0o4775, False),
        (0, stat.S_IFLNK | 0o4755, False),
    ],
)
def test_helper_permissions(owner, mode, valid):
    assert electron.valid_helper(SimpleNamespace(st_uid=owner, st_mode=mode)) is valid


@pytest.fixture
def install(tmp_path, monkeypatch):
    dist = tmp_path / "frontend/node_modules/electron/dist"
    dist.mkdir(parents=True)
    for name in ("electron", "chrome-sandbox", "icudtl.dat"):
        (dist / name).write_text(name)
    (dist / "resources").mkdir()
    helper = tmp_path / "system/chrome-sandbox"
    helper.parent.mkdir()
    helper.write_text("system")
    monkeypatch.setattr(electron, "ROOT", tmp_path)
    monkeypatch.setattr(electron, "restricted_session", lambda: True)
    monkeypatch.setattr(electron, "SYSTEM_HELPERS", [helper])
    return dist, helper


def test_native_and_missing_helper_leave_installation_untouched(install, monkeypatch, capsys):
    dist, helper = install
    assert not electron.system_helper(helper)
    assert electron.runtime_dir() == dist
    assert "--web" in capsys.readouterr().err
    monkeypatch.setattr(electron, "restricted_session", lambda: False)
    monkeypatch.setattr(electron, "system_helper", lambda _: pytest.fail("unnecessary lookup"))
    assert electron.runtime_dir() == dist
    assert not (electron.ROOT / ".local").exists()


@pytest.mark.parametrize("cross_device", [False, True])
def test_reuse_helper_and_follow_electron_reinstall(install, monkeypatch, cross_device):
    dist, helper = install
    monkeypatch.setattr(electron, "system_helper", lambda p: p == helper)
    if cross_device:

        def other_device(*args):
            raise OSError(errno.EXDEV, "cross-device link")

        monkeypatch.setattr(electron.os, "link", other_device)
    target = electron.runtime_dir()
    binary = target / "electron"
    assert not binary.is_symlink()
    assert binary.samefile(dist / "electron") is not cross_device
    assert (target / "chrome-sandbox").samefile(helper)
    assert (target / "resources").samefile(dist / "resources")
    assert (target / "icudtl.dat").samefile(dist / "icudtl.dat")
    before = binary.stat().st_ino
    assert (electron.runtime_dir() / "electron").stat().st_ino == before
    (dist / "new").write_text("updated electron")
    (dist / "new").replace(dist / "electron")
    assert (electron.runtime_dir() / "electron").read_text() == "updated electron"
    assert (dist / "chrome-sandbox").read_text() == "chrome-sandbox"
