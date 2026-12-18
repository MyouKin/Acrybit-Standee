"""These tests deliberately do not import torch or run the optional generator."""

import json
import struct
import time

import numpy as np
import pytest
from media import checkerboards

from backend.perception.calibration import calibrate
from tools.character_creator.limited_inference import preserve_sleeves
from tools.character_creator.planning import Layer, Plan, from_detections, match_layers, save_plan


def test_joined_sleeves_survive_lossy_left_right_split():
    part = {"mask": np.ones((8, 10), dtype=bool)}
    speck = {"img": np.full((1, 1, 4), 255, dtype=np.uint8)}
    faint = {"img": np.full((8, 10, 4), 10, dtype=np.uint8)}
    pieces = {"handwear-l": faint, "handwear-r": speck}
    checked = preserve_sleeves(lambda tag, original: pieces)
    assert checked("handwear", part)["handwear"] is part
    assert checked("eyelash", part) is pieces
    for side in pieces:
        pieces[side] = {"img": np.full((8, 5, 4), 255, dtype=np.uint8)}
    assert checked("handwear", part) is pieces


def test_checkerboard_calibration():
    result = calibrate(list(checkerboards()), 9, 6, 24)
    assert result["accepted"] == list(range(8))
    assert result["rms"] < 0.5 and len(result["distortion"]) == 5
    for key, value in {"width": 960, "height": 720, "fx": 850, "fy": 840, "cx": 480, "cy": 360}.items():
        assert result[key] == pytest.approx(value, abs=3.2)


def test_invalid_calibration(client, png):
    with pytest.raises(ValueError):
        calibrate([], 9, 6, 20)
    files = [("files", (f"{i}.png", png, "image/png")) for i in range(4)]
    assert client.post("/api/calibrate", files=files).status_code == 422


def test_plan_only_and_no_unintended_generation(tmp_path, png, monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("No inference or networking permitted in plan-only tests")

    monkeypatch.setattr("tools.character_creator.planning.vision", forbidden)
    src = tmp_path / "input.png"
    src.write_bytes(png)
    root = tmp_path / "planning"
    plan = save_plan(src, root)
    assert (root / "PLAN.md").is_file() and len(plan.layers) >= 12
    assert "几何" in plan.rationale
    assert plan == save_plan(src, root)
    assert json.loads((root / "source.json").read_text())["size"] == [17, 47]
    assert len(list(root.glob("*.png"))) == 0
    with pytest.raises(ValueError, match="不同"):
        save_plan(src, root, goal="another goal")


def test_auto_rig_adaptation_pairs_character_sides(tmp_path, png):
    data = {
        "rationale": "test",
        "parts": [
            ["back_hair", [10, 0, 760, 820], "head", "strand", "hair", "test", [0.5, 0.1], [0.5, 0.85]],
            ["eyewhite", [600, 50, 710, 135], "face", "auto", "eye", "left"],
            ["eyewhite", [100, 50, 200, 155], "face", "auto", "eye", "right"],
            {
                "name": "eyewear",
                "box": [0, 45, 750, 155],
                "parent": "head",
                "physics": "auto",
                "prompt": "glasses",
                "reason": "test",
            },
        ],
    }
    plan = from_detections(data)
    hair, left, right, glasses = plan.layers
    assert (left.name, right.name) == ("eyewhite-l", "eyewhite-r")
    assert hair.name == "back hair" and hair.max_deg == 7 and hair.tip == (0.5, 0.85)
    assert glasses.physics == "fixed" and hair.parent == "head"
    assert Plan.model_validate_json(plan.model_dump_json()) == plan
    src = tmp_path / "source.png"
    src.write_bytes(png)
    (tmp_path / "parts.json").write_text(json.dumps(data))
    assert save_plan(src, tmp_path / "external", external=tmp_path / "parts.json") == plan
    with pytest.raises(ValueError):
        Plan(rationale="dup", layers=[hair, hair])


@pytest.mark.parametrize(
    "extra",
    [
        {"name": "../escape"},
        {"box": [0, 0, -1, 0]},
        {"box": [10, 12, 999, 1100]},
        {"physics": "swing"},
        {"pivot": [-0.2, 0.7]},
        {"max_deg": 180},
        {"cylindrical_turn": "project", "parent": "body"},
        {"tip": [0.1, 0.25]},
    ],
)
def test_plan_constraints(extra):
    valid = {"name": "face", "box": [100, 20, 760, 300], "prompt": "face only", "reason": "test"}
    with pytest.raises(ValueError):
        Layer.model_validate({**valid, **extra})


def test_measured_layers_reimport_at_same_size_and_position(tmp_path, png):
    src = tmp_path / "base.png"
    src.write_bytes(png)
    original = save_plan(src, tmp_path / "draft")
    data = tmp_path / "measurements.json"
    data.write_text(
        json.dumps(
            {
                "canvas": [1536, 1536],
                "bottom_to_top": [
                    {"name": "back hair", "rect": [630, 24, 423, 694]},
                    {"name": "mouth", "rect": [732, 215, 19, 12]},
                ],
            }
        )
    )
    match_layers(tmp_path, data, original, [1024, 1536])
    final = Plan.model_validate_json((tmp_path / "plan.json").read_text())
    assert Plan.model_validate_json((tmp_path / "proposal.json").read_text()) == original
    assert [x.name for x in final.layers] == ["back hair", "mouth"]
    for entry, expected in zip(final.layers, [(374, 24, 423, 694), (476, 215, 19, 12)], strict=True):
        x, y, a, b = (round(k * v / 1000) for k, v in zip(entry.box, [1024, 1536, 1024, 1536], strict=True))
        assert (x, y, a - x, b - y) == expected


def test_pose_viewer_is_scoped_to_review_frames(client, tmp_path, png):
    slug = client.post("/api/import", files={"files": ("photo.png", png)}).json()["id"]
    route = f"/api/creator/{slug}"
    assert client.get(route + "/review").json() == {"poses": []}
    review = tmp_path / "creation" / slug / "package/review"
    review.mkdir(parents=True)
    (review / "blink.png").write_bytes(png)
    (review / "other.png").write_bytes(png)
    (review / "link.png").symlink_to(review / "other.png")
    (review / "parameters.json").write_text(
        json.dumps(
            {
                "poses": [
                    {"id": "blink", "label": "闭眼", "check": "检测到变化", "actual": [11]},
                    {"id": "link", "label": "链接"},
                    {"id": "../hidden", "label": "不可见"},
                    {"id": "missing", "label": "缺失"},
                ],
                "capabilities": {"parameters": [1, 2]},
                "binding_warnings": ["private"],
            }
        )
    )
    info = client.get(route + "/review").json()
    assert info == {
        "poses": [{"id": "blink", "label": "闭眼", "check": "检测到变化", "index": 0}],
        "parameters": 2,
    }
    assert client.get(route + "/poses/blink").content == png
    for invalid in ("other", "link", "unknown", "parameters.json"):
        assert client.get(route + "/poses/" + invalid).status_code == 404
    (review / "parameters.json").write_text("{")
    assert client.get(route + "/review").json() == {"poses": []}
    assert client.get(route + "/poses/blink").status_code == 404


def test_no_creator_job_for_runtime_pack(client):
    assert client.get("/api/creator/acry").status_code == 404
    assert client.post("/api/creator/missing?plan_only=false").status_code == 404


def test_large_checkerboard_refines_at_original_resolution():
    import cv2
    import numpy as np

    samples = []
    for raw in checkerboards(6):
        gray = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_GRAYSCALE)
        high = cv2.resize(gray, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
        samples.append(cv2.imencode(".png", high)[1].tobytes())
    report = calibrate(samples, 9, 6, 24)
    assert report["width"] == 1920 and report["height"] == 1440
    assert report["fx"] == pytest.approx(1700, abs=16)
    assert report["rms"] < 1.5


def test_lightweight_plan_without_creator(client, png, monkeypatch, tmp_path):
    from backend.persona.creator import Creator

    monkeypatch.setattr(Creator, "binder_installed", staticmethod(lambda: False))
    slug = client.post("/api/import", files={"files": ("figure.png", png)}).json()["id"]
    route = "/api/creator/" + slug
    state = client.get(route).json()
    assert not state["binder"] and not state["available"]
    assert client.post(route + "?plan_only=true").status_code == 200
    for _ in range(100):
        state = client.get(route).json()
        if not state["running"]:
            break
        time.sleep(0.1)
    assert state["step"] == "planned" and state["plan"]["layers"]
    assert not (tmp_path / "creation" / slug / "job.json").exists()
    assert client.post(route + "?plan_only=false").status_code == 409


def test_upload_layers_is_private_bounded_and_recoverable(client, tmp_path, png, monkeypatch):
    from backend.persona.creator import Creator

    monkeypatch.setattr(Creator, "binder_installed", staticmethod(lambda: False))
    slug = client.post("/api/import", files={"files": ("base.png", png)}).json()["id"]
    route = f"/api/creator/{slug}/layers"
    folder = tmp_path / "creation" / slug
    assert client.put("/api/creator/acry/layers", files={"file": ("bad.psd", png)}).status_code == 404

    def psd(w, h):
        return struct.pack(">4sH6xHIIHH", b"8BPS", 1, 4, h, w, 8, 3) + bytes(160)

    for raw in [png, psd(750, 1024), psd(4000, 4000)]:
        assert client.put(route, files={"file": ("bad.psd", raw)}).status_code == 422
    assert not (folder / "input.psd").exists()
    # The HTTP handler preflights the PSD header only. Decoding happens in the binder.
    valid = psd(1024, 1024)
    reply = client.put(route, files={"file": ("../other.psd", valid)})
    assert reply.status_code == 200 and reply.json()["layers"]
    assert (folder / "input.psd").read_bytes() == valid and not (folder.parent / "other.psd").exists()
    assert client.put(route, files={"file": ("bad.psd", png)}).status_code == 422
    assert (folder / "input.psd").read_bytes() == valid
    assert client.post(f"/api/creator/{slug}?plan_only=false").status_code == 409
    (folder / "job.json").write_text("{}")
    assert not client.delete(route).json()["layers"]
    assert not (folder / "job.json").exists() and not (folder / "input.psd").exists()
    (folder / "prepared").mkdir()
    (folder / "prepared/a.psd").write_bytes(valid)
    assert client.put(route, files={"file": ("new.psd", valid)}).status_code == 409
