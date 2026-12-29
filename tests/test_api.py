import io
import json
import stat
import zipfile

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.main import create_app
from backend.persona.packs import safe_path


def responses(r):
    assert r.headers["content-type"].startswith("application/x-ndjson")
    return [json.loads(row) for row in r.text.splitlines()]


def bundle(entries):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, body in entries.items():
            z.writestr(name, body)
    return out.getvalue()


def test_only_trusted_local_session(app):
    with TestClient(app, base_url="http://127.0.0.1") as c:
        assert c.get("/health").json() == {"ready": True}
        assert c.get("/api/state").status_code == 401
        assert c.get("/api/sdk/core.js").status_code == 401
        assert c.post("/session", headers={"x-session": "wrong"}).status_code == 403
        with pytest.raises(WebSocketDisconnect), c.websocket_connect("/api/host"):
            pass
        r = c.post("/session", headers={"x-session": "test-session"})
        cookie = r.headers["set-cookie"].lower()
        assert all(key in cookie for key in ("httponly", "samesite=strict", "path=/api"))
        assert c.get("/api/state", headers={"origin": "https://arbitrary.invalid"}).status_code == 403
        assert c.get("/api/state", headers={"host": "other.invalid"}).status_code == 403
        state = c.get("/api/state", headers={"origin": "http://127.0.0.1"})
        assert state.status_code == 200
        assert "frame-ancestors 'none'" in state.headers["content-security-policy"]
        assert state.headers["cache-control"] == "no-store"
        assert any(item["id"] == "acry" for item in state.json()["characters"])


def test_motion_models_match_availability_and_only_serve_known_files(client, tmp_path, monkeypatch):
    monkeypatch.setattr("backend.main.ROOT", tmp_path)
    monkeypatch.setattr("backend.main.LOCAL", tmp_path / ".local")
    bundled = tmp_path / "vision"
    downloaded = tmp_path / ".local/downloads"
    bundled.mkdir()
    downloaded.mkdir(parents=True)
    (downloaded / "face_landmarker.task").write_bytes(b"download")
    (bundled / "face_landmarker.task").write_bytes(b"release")
    (bundled / "pose_landmarker_lite.task").write_bytes(b"body")
    (bundled / "private.task").write_bytes(b"private")
    state = client.get("/api/state").json()
    assert state["tracker"] and state["body_tracker"] and not state["hand_tracker"]
    assert client.get("/api/sdk/face_landmarker.task").content == b"release"
    (bundled / "face_landmarker.task").unlink()
    assert client.get("/api/sdk/face_landmarker.task").content == b"download"
    assert client.get("/api/sdk/private.task").status_code == 404


def test_keys_do_not_roundtrip_and_are_scoped(client, app, tmp_path):
    cfg = {
        "selected": "acry",
        "llm": {"provider": "openai", "base_url": "https://service.invalid/v1", "model": "example"},
        "speech": {"provider": "openai", "base_url": "https://service.invalid/v1"},
    }
    secret = "test-value-not-for-frontend"
    saved = client.put("/api/settings", json={**cfg, "llm_key": secret})
    assert saved.json()["llm_key_set"] and not saved.json()["speech_key_set"]
    assert secret not in saved.text and secret not in client.get("/api/state").text
    assert app.state.store.secret("llm", app.state.store.preferences().llm) == secret
    alt = {**cfg, "llm": {**cfg["llm"], "base_url": "https://different.invalid/v1"}}
    assert not client.put("/api/settings", json=alt).json()["llm_key_set"]
    assert client.put("/api/settings", json=cfg).json()["llm_key_set"]
    assert not client.put("/api/settings", json={**cfg, "llm_key": ""}).json()["llm_key_set"]
    assert stat.S_IMODE((tmp_path / "acrybit.sqlite3").stat().st_mode) == 0o600
    for value in (
        "file:///example",
        "data:text/plain,abc",
        "https://user:pwd@api.invalid",
        "https://api.invalid/?key=" + secret,
    ):
        res = client.put("/api/settings", json={"llm": {"base_url": value}, "llm_key": secret})
        assert res.status_code == 422 and secret not in res.text


def test_upper_only_metadata_is_opt_in_and_strict(client, png):
    assert all(not c["upper_only"] for c in client.get("/api/state").json()["characters"])

    def upload(value):
        meta = json.dumps({"model": "image.png", "kind": "portrait", "upper_only": value})
        data = bundle({"character.json": meta, "image.png": png})
        return client.post("/api/import", files={"files": ("bust.zip", data)})

    assert upload("false").status_code == 422
    entry = upload(True).json()
    assert entry["upper_only"] is True
    saved = next(c for c in client.get("/api/state").json()["characters"] if c["id"] == entry["id"])
    assert saved["upper_only"] is True


def test_import_edit_memory_chat_persistence(tmp_path, png, catalog):
    doc = json.dumps({"id": "acry", "name": "橙", "model": "image.png", "kind": "portrait"})
    data = bundle(
        {
            "demo/character.json": doc,
            "demo/image.png": png,
            "demo/persona.md": "一个安静的朋友。",
            "demo/unused.js": "never included",
        }
    )
    with TestClient(create_app(tmp_path), cookies={}) as c0:
        assert c0.get("/api/state").status_code == 401

    def new():
        return TestClient(create_app(tmp_path, token="private"), cookies={"acrybit_session": "private"})

    with new() as c:
        result = c.post("/api/import", files={"files": ("demo.zip", data)})
        assert result.status_code == 200, result.text
        info = result.json()
        assert info["id"].startswith("local-") and info["name"] == "橙"
        root = "/api/characters/" + info["id"]
        assert c.get(root + "/asset/image.png").content == png
        assert not (tmp_path / "characters" / info["id"] / "unused.js").exists()
        assert c.get(root + "/asset/persona.md").status_code == 404
        profile = c.get(root).json()["profile"]
        assert profile["persona"] == "一个安静的朋友。"
        profile.update(name="小橙", memory="今天买了橘子")
        assert c.put(root, json=profile).status_code == 200
        stream = responses(
            c.post(root + "/chat", json={"text": "还记得吗？", "catalog": catalog.model_dump()})
        )
        assert len(stream) > 3 and stream[-1] == {"type": "done"}
        assert stream[-2]["type"] == "behavior" and stream[-2]["value"]["behavior"]
        assert "今天买了橘子" in "".join(e["text"] for e in stream[:-2])
        assert c.get("/api/characters/acry").json()["history"] == []
        assert c.put("/api/visuals", json={"mode": "camera", "cal": {"scale": 1.4}}).status_code == 200
    with new() as c:
        detail = c.get(root).json()
        assert detail["profile"]["name"] == "小橙" and len(detail["history"]) == 2
        assert c.get("/api/state").json()["visuals"] == {"mode": "sky", "cal": {"scale": 1.4}}
        assert c.delete(root + "/history").status_code == 200
        assert c.get(root).json()["history"] == []


@pytest.mark.parametrize(
    "entry",
    ["../outside.png", "/etc/image.png", "https://remote/image.png", "%2e%2e/img.png"],
)
def test_reject_unsafe_paths(tmp_path, entry):
    with pytest.raises(ValueError):
        safe_path(tmp_path, entry)


def test_import_rejects_invalid_and_incomplete(client, png, tmp_path):
    bodies = [
        ("err.zip", b"not a zip"),
        ("bad.png", b"not an image"),
        ("bad.zip", bundle({"../outside.png": png, "inside.png": png})),
        ("ambiguous.zip", bundle({"a.png": png, "b.png": png})),
        (
            "miss.zip",
            bundle(
                {
                    "missing.model3.json": json.dumps(
                        {"FileReferences": {"Moc": "missing.moc3", "Textures": ["a.png"]}}
                    ),
                    "a.png": png,
                }
            ),
        ),
        ("empty.zip", bundle({"a.js": "not a model"})),
    ]
    for data in bodies:
        assert client.post("/api/import", files={"files": data}).status_code == 422
    assert not (tmp_path / "outside.png").exists()
    assert list((tmp_path / "characters").iterdir()) == []


def test_workshop_lifecycle(client, catalog):
    spec = catalog.model_dump()
    result = client.post("/api/motion", json={"catalog": spec, "prompt": "向左看"}).json()
    assert result["source"] == "offline"
    clip = result["motion"]
    base = {"catalog": spec, "motion": clip}
    changed = client.post("/api/motion/adjust", json={**base, "tempo": 0.8, "strength": 0.5}).json()
    assert changed["duration_ms"] == round(clip["duration_ms"] / 0.8)
    assert client.post("/api/motion/adjust", json={**base, "tempo": 10}).status_code == 422
    url = "/api/characters/acry/motions"
    new = client.post(url, json=base).json()
    assert new["motion"] == clip
    assert client.get("/api/characters/acry").json()["motions"] == [new]
    data = client.post("/api/motion/export", json=base).json()
    assert data["Meta"]["CurveCount"] == len(clip["curves"])
    assert client.delete(url + "/" + new["id"]).status_code == 200
    assert client.get("/api/characters/acry").json()["motions"] == []
    clip["curves"][0]["parameter"] = "costume"
    for path in ("/api/motion/export", url):
        assert client.post(path, json=base).status_code == 422
