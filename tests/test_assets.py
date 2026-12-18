import hashlib
import json
import os
import zipfile

import pytest
from PIL import Image

from backend.protocol.frames import Display
from tools.embedded_export.export import export
from tools.embedded_export.manifest import encode_rgba
from tools.embedded_export.receive import controls
from tools.motion_workshop.export import prepare, write


def test_rgb565_alpha():
    image = Image.new("RGBA", (2, 1))
    image.putdata([(255, 0, 0, 255), (0, 255, 0, 69)])
    rgb, alpha = encode_rgba(image, 2, 1)
    assert rgb == b"\xf8\x00\x07\xe0" and alpha == bytes([255, 69])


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
    doc = json.loads((dest / "acrybit.json").read_text())
    assert [x["size"] for x in doc["files"]] == [320 * 480, 320 * 480 * 2]
    assert doc["version"] == 1 and doc["parameter_map"][0]["pose"] == "head.pitch"
    assert all(r["id"] != "OutfitToggle" for r in doc["parameter_map"])
    for item in doc["files"]:
        assert hashlib.sha256((dest / item["path"]).read_bytes()).hexdigest() == item["sha256"]
    assert not (dest / "persona.md").exists()
    with pytest.raises(ValueError):
        export(report, dest, mode="planes")


@pytest.mark.parametrize(("profile", "geometry"), [("s3", (240, 320, 10)), ("p43", (480, 800, 24))])
def test_legacy_profiles_are_explicit(tmp_path, report, profile, geometry):
    info = export(report, tmp_path / profile, profile=profile)
    assert "board" not in info
    assert tuple(info["display"][k] for k in ("width", "height", "fps")) == geometry


def test_external_p4_files_are_not_moc3_conversion(tmp_path, report):
    other = tmp_path / "converted"
    other.mkdir()
    dest = tmp_path / "device"
    (other / "me.l2d").write_bytes(b"synthetic data")
    (other / "me.moc3").write_bytes(b"ignore")
    with pytest.raises(ValueError):
        export(report, dest, mode="p4", profile="p4", converted=other)
    assert not dest.exists()
    for file in ("me_tex.rgb565", "me_tex.alpha", "me.motion"):
        (other / file).write_bytes(b"synthetic data")
    info = export(report, dest, mode="p4", profile="p4", converted=other, fps=17)
    assert info["display"]["fps"] == 17
    assert (dest / info["entry"]).is_file()
    assert len(list((dest / "live2d").iterdir())) == 4
    assert not (dest / "live2d/me.moc3").exists()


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


def test_workshop_offline(tmp_path, report):
    a, native = prepare(report, prompt="轻轻点头")
    data, exported = write(tmp_path / "nod", a, native)
    assert json.loads(exported.read_text())["Curves"][0]["Id"] == "Tilt"
    adjusted, _ = prepare(report, clip=data, tempo=0.5)
    assert adjusted.duration_ms == 2 * a.duration_ms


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
