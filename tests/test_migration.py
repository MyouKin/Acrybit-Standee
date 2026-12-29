import json
import zipfile

import pytest

from backend.storage.portable import restore, snapshot
from backend.storage.store import Store
from scripts.migrate import checked_parts, choose_destination, extract, private_files, sha


def test_snapshot_is_consistent_private_and_detached(tmp_path):
    original = tmp_path / "old"
    db = Store(original)
    db.put("prefs", {"selected": "acry", "llm": {"provider": "local", "model": "old-hash", "context": 4096}})
    db.put("visuals", {"rear": {"id": "machine-specific", "fps": 10}, "cal": {"screenW": 48.96}})
    db.put("secret:llm:test", "key-value")
    db.put("other", "ignored")
    db.append_turn("acry", "not copied", "reply")
    state = snapshot(original)
    assert set(state["kv"]) == {"prefs", "visuals"}
    assert "machine-specific" not in json.dumps(state)
    assert "old-hash" not in json.dumps(state)
    assert db.preferences().llm.model == "old-hash"
    db.close()
    dest = tmp_path / "target"
    restore(dest, state)
    data = Store(dest)
    assert not data.history("acry")
    assert data.preferences().llm.provider == "mock"
    assert data.preferences().llm.context == 4096
    assert data.get("visuals")["cal"]["screenW"] == 48.96
    data.close()
    with pytest.raises(FileExistsError):
        restore(dest, state)


def test_private_files_exclude_runtime_and_inference_assets(tmp_path):
    home = tmp_path / ".local/user"
    for name in [
        "characters/one/original.png",
        "characters/one/test.gguf",
        "characters/one/test.safetensors",
        "electron/Cookies",
        "window.json",
        "creation/pending/status.json",
        "creation/pending/portrait.png",
    ]:
        f = home / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("{}")
    assert {name for _, name in private_files(tmp_path, home)} == {
        ".local/user/characters/one/original.png",
        ".local/user/window.json",
    }


def test_migration_never_overwrites_or_escapes(tmp_path):
    with pytest.raises(ValueError):
        choose_destination(tmp_path, "12345678")
    with zipfile.ZipFile(tmp_path / "bad.zip", "w") as z:
        z.writestr("../outside", b"test")
        z.writestr(".git/config", b"test")
    with zipfile.ZipFile(tmp_path / "bad.zip") as z:
        for name in z.namelist():
            with pytest.raises(ValueError):
                extract(z, name, tmp_path / "safe")
    assert not (tmp_path / "outside").exists()


def test_bad_sidecar_is_rejected_before_install(tmp_path):
    archive = tmp_path / "desktop.tar.zst"
    archive.write_bytes(b"123")
    meta = {"parts": {archive.name: {"sha256": sha(archive), "size": 3}}}
    assert checked_parts(tmp_path / "app", meta) == ["desktop"]
    archive.write_bytes(b"321")
    with pytest.raises(ValueError):
        checked_parts(tmp_path / "app", meta)
