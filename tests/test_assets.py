import hashlib
import json
import os
import zipfile

import pytest
from PIL import Image

from backend.protocol.frames import Display
from tools.embedded_export.export import export
from tools.embedded_export.receive import controls


@pytest.fixture
def report(tmp_path, catalog):
    root = tmp_path / "avatar"
    review = root / "review"
    review.mkdir(parents=True)
    (root / "persona.md").write_text("should stay local")
    Image.new("RGBA", (80, 160), (255, 0, 0, 128)).save(review / "neutral.png")
    doc = {
        "version": 1,
        "model": "example",
        "capabilities": catalog.model_dump(),
        "poses": [{"id": "neutral", "map": {}}],
    }
    (review / "parameters.json").write_text(json.dumps(doc))
    return root


def test_baked_manifest_and_hashes(tmp_path, report):
    dest = tmp_path / "test"
    info = export(report, dest, mode="planes")
    assert info["profile"] == "p4"
    assert info["board"] == "ESP32-P4-WIFI6-Touch-LCD-3.5" and info["sku"] == "33360"
    assert info["display"] == Display().model_dump()
    assert info["pose_hz"] == 30
    doc = json.loads((dest / "acrybit.json").read_text())
    assert [x["size"] for x in doc["files"]] == [320 * 480, 320 * 480 * 2]
    assert doc["version"] == 1 and doc["parameter_map"][0]["pose"] == "head.pitch"
    assert all(r["id"] != "OutfitToggle" for r in doc["parameter_map"])
    for item in doc["files"]:
        assert hashlib.sha256((dest / item["path"]).read_bytes()).hexdigest() == item["sha256"]
    assert not (dest / "persona.md").exists()
    with pytest.raises(ValueError):
        export(report, dest, mode="planes")


def test_pose_channels():
    rotation = {"yaw": 0.12, "pitch": -0.05, "roll": 0.17}
    event = {
        "type": "pose",
        "version": 1,
        "timestamp": 1,
        "state": "idle",
        "pose": {
            "head": rotation,
            "body": rotation,
            "gaze": {"x": 0.1, "y": -0.1},
            "eyes": {"left_open": 0, "right_open": 0.9, "smile": 0.5},
            "brows": {"left": 0, "right": 0, "angle": 0},
            "mouth": {"open": 0.25, "form": 0.45},
            "breath": 0.65,
        },
    }
    assert list(map(float, controls(event).split())) == [
        0.12,
        -0.05,
        0.17,
        0,
        0.9,
        0.25,
        0.5,
        0.1,
        -0.1,
        0.65,
        0.45,
    ]
    with pytest.raises(ValueError):
        controls({**event, "version": 2})


def test_zip_works_from_reproducible_source_and_ignores_symlinks(tmp_path):
    from tools.character_creator.create import archive

    root = tmp_path / "character"
    root.mkdir()
    template = root / "voice.json"
    template.write_bytes(b"{}")
    os.utime(template, times=(0, 0))
    (root / "unwanted").symlink_to(template)
    target = tmp_path / "role.zip"
    archive(root, target)
    with zipfile.ZipFile(target) as zipped:
        assert zipped.namelist() == ["voice.json"]
        assert zipped.getinfo("voice.json").date_time[0] >= 1980
        assert zipped.read("voice.json") == b"{}"
