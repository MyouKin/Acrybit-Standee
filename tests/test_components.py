"""The authenticated app may request known assets, never an arbitrary command."""

import asyncio
from pathlib import Path

import pytest
from fastapi import HTTPException

from backend.components import Components, Install
from backend.resources import Resources


def test_install_contract(client):
    for body in [
        {"component": "demo"},
        {"component": "demo", "accept_licenses": "yes"},
        {"component": "../demo"},
        {"component": "tracker", "url": "https://invalid"},
        {"component": "creator;invalid"},
        {"component": "--accept-licenses"},
    ]:
        assert client.post("/api/components", json=body).status_code == 422
    assert client.get("/api/components").json()["status"] == "idle"
    assert client.delete("/api/components").status_code == 200


def test_install_job_cancellation(monkeypatch, tmp_path):
    script = tmp_path / "scripts/setup.sh"
    script.parent.mkdir()
    script.write_text("#!/bin/sh\nexec sleep 15\n")
    script.chmod(0o700)
    monkeypatch.setattr("backend.components.ROOT", tmp_path)
    monkeypatch.setattr("backend.components.LOCAL", tmp_path)

    async def scenario():
        mgr = Components(None)
        job = await mgr.start(Install(component="tracker"))
        assert job["status"] == "installing"
        with pytest.raises(HTTPException) as err:
            await mgr.start(Install(component="creator"))
        assert err.value.status_code == 409
        assert (await mgr.cancel())["status"] == "cancelled"
        assert not mgr.job
        script.write_text('#!/bin/sh\n[ "$ACRYBIT_IN_APP" = 1 ] && [ "$1" = "--small" ]\n')
        await mgr.start(Install(component="small"))
        await mgr.watcher
        assert mgr.status == "done" and not mgr.job

    asyncio.run(scenario())


def test_memory_api(client, monkeypatch):
    monkeypatch.setattr("backend.main.available", lambda: Resources(8123, 5970, 88))
    result = client.get("/api/compute").json()
    assert result == {
        "ram": 8123,
        "vram": 5970,
        "utilization": 88,
        "loaded": False,
        "creating": False,
        "gpu_offload": None,
    }
    assert client.delete("/api/compute").json() == result


def test_full_gpu_switches_to_cpu_only_when_ram_is_adequate():
    from backend.llm.local import allow_offload

    budget = {"model": 6168, "context": 4096}
    assert allow_offload(Resources(16400, 11500), **budget)
    assert not allow_offload(Resources(16400, 7000), **budget)
    assert not allow_offload(Resources(16400, None), **budget)
    assert not allow_offload(Resources(16400, 11500), cpu_only=True, **budget)
    for poor in (Resources(9400, 600), Resources(6700, 11000), Resources(15800, 6800)):
        with pytest.raises(RuntimeError, match="余量"):
            allow_offload(poor, **budget)
    with pytest.raises(RuntimeError, match="余量"):
        allow_offload(Resources(16400, 6600), projection=700, **budget)


def test_no_probe_never_auto_offloads(monkeypatch, tmp_path):
    from backend.llm import local

    dummy = tmp_path / "model.gguf"
    dummy.write_bytes(b"text")
    monkeypatch.setattr(local, "models", lambda: {"cpu": dummy})
    monkeypatch.setattr(local, "find_runtime", lambda: (Path("/mock/nvidia"), {}))
    monkeypatch.setattr(local, "available", lambda: Resources(12500, None))

    async def no_server(*args, **opts):
        assert opts["env"]["CUDA_VISIBLE_DEVICES"] == "-1"
        assert args[args.index("--n-gpu-layers") + 1] == "0"
        raise OSError("fake service")

    monkeypatch.setattr(local.asyncio, "create_subprocess_exec", no_server)
    with pytest.raises(OSError, match="fake service"):
        asyncio.run(local.LocalEngine().ensure("cpu", 4096))


def test_installer_stages_before_registration(tmp_path):
    from scripts.assets import publish, staging

    target = tmp_path / "demo"
    with pytest.raises(OSError), staging(tmp_path) as work:
        (work / "demo").mkdir()
        (work / "demo" / "character.json").write_text("incomplete")
        raise OSError("simulate interruption")
    assert not target.exists() and not list(tmp_path.iterdir())
    for version in ("first", "repair"):
        with staging(tmp_path) as work:
            demo = work / "demo"
            demo.mkdir()
            (demo / "model").mkdir()
            (demo / "model" / "moc").write_text(version)
            (demo / "character.json").write_text(version)
            publish(demo, target)
            assert (target / "character.json").read_text() == version
            assert (target / "model/moc").read_text() == version
            if version == "first":
                (target / "extra").write_text("keep me")
    assert (target / "extra").read_text() == "keep me"


def test_installer_does_not_repair_through_symlink(tmp_path):
    from scripts.assets import publish, staging

    destination = tmp_path / "unrelated"
    destination.mkdir()
    (tmp_path / "model").symlink_to(destination)
    with staging(tmp_path) as work:
        (work / "model").mkdir()
        (work / "model" / "asset").write_text("data")
        with pytest.raises(ValueError):
            publish(work / "model", tmp_path / "model")
        assert not list(destination.iterdir())
