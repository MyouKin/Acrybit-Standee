"""Exercise real HTTP clients against a loopback test double, never a cloud service."""

import io
import json
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from backend.config import Preferences, Profile, Provider
from backend.llm.dialogue import Chat, messages
from backend.llm.local import LocalEngine
from backend.resources import ComputeLease, Resources


@pytest.fixture
def upstream():
    seen = []

    class Upstream(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            auth = self.headers.get("authorization")
            seen.append((self.path, auth, None))
            if self.path.startswith("/redirect/"):
                self.send_response(302)
                self.send_header("Location", "/other/models")
                self.end_headers()
                return
            if self.path.startswith("/unauthorized/"):
                self.send_error(401)
                return
            self.send_response(200)
            self.end_headers()
            if self.path.startswith("/bad/"):
                self.wfile.write(b"not JSON")
                return
            if self.path.startswith("/large/"):
                self.wfile.write(b" " * (2 * 1024**2 + 4))
                return
            if self.path == "/api/tags":
                data = {"models": [{"name": "local:8b"}, {"model": "local:3b"}, {"name": "local:8b"}]}
            else:
                data = {"data": [{"id": "chat-1"}, {"id": "chat-2"}, {"id": auth}, {"id": ""}, None]}
            self.wfile.write(json.dumps(data).encode())

        def do_POST(self):
            payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            seen.append((self.path, self.headers.get("authorization"), payload))
            model = payload.get("model")
            if model == "unavailable":
                self.send_error(503)
                return
            self.send_response(200)
            if self.path.endswith("/audio/speech"):
                self.send_header("Content-Type", "audio/wav")
                self.end_headers()
                out = io.BytesIO()
                with wave.open(out, "wb") as f:
                    f.setnchannels(1)
                    f.setsampwidth(2)
                    f.setframerate(16000)
                    f.writeframes(b"\0" * 3200)
                self.wfile.write(out.getvalue())
                return
            ollama = self.path == "/api/chat"
            self.send_header("Content-Type", "application/x-ndjson" if ollama else "text/event-stream")
            self.end_headers()
            meta = {
                "emotion": {"name": "happy", "intensity": 0.4},
                "behavior": [{"gesture": "wink"}],
                "speech_style": {"speed": 1.08, "energy": 0.7},
            }
            parts = ["晚上", "好呀。", "@", "@" + json.dumps(meta)]
            if model.startswith("curves"):
                identifier = "Tilt" if model == "curves-repair" and len(seen) >= 2 else "Unknown"
                parts = [
                    json.dumps(
                        {
                            "name": "nod",
                            "duration_ms": 1200,
                            "curves": [
                                {
                                    "parameter": identifier,
                                    "mode": "additive",
                                    "keyframes": [
                                        {"t_ms": 0, "value": 0},
                                        {"t_ms": 300, "value": -5},
                                        {"t_ms": 1200, "value": 0},
                                    ],
                                }
                            ],
                        }
                    )
                ]
            elif model == "envelope":
                parts = ["\n" + json.dumps({**meta, "text": "我在这里。"}, ensure_ascii=False)]
            elif model == "reversed":
                parts = ["@", "@" + json.dumps(meta), "\n你回来啦。"]
            elif model == "tagged":
                parts = ["@@", json.dumps({**meta, "text": "看到了。"}, ensure_ascii=False)]
            elif model == "reasoning":
                parts = ["<th", "ink>private content", "</t", "hink>\n我们走吧。", "@@" + json.dumps(meta)]
            elif model == "only-action":
                parts = ["@@", json.dumps(meta)]
            elif model == "plain":
                parts = ["hello@", "example.com"]
            elif model == "bad-meta":
                parts = ["风很轻。@@", '{"behavior":[{"gesture":"delete"}]}']
            elif model == "broken":
                self.wfile.write(b"data: INVALID\n\n")
                return
            if not ollama:
                self.wfile.write(b": heartbeat\nevent: message\n\n")
            for text in parts:
                if ollama:
                    event = json.dumps({"message": {"content": text}}, ensure_ascii=False) + "\n"
                else:
                    event = (
                        "data: "
                        + json.dumps({"choices": [{"delta": {"content": text}}]}, ensure_ascii=False)
                        + "\n\n"
                    )
                self.wfile.write(event.encode())
                self.wfile.flush()
            self.wfile.write(b'{"done":true}\n' if ollama else b"data: [DONE]\n\n")

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
    thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.015}, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{httpd.server_port}", seen
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(2)


def switch(client, base, provider, model, **params):
    cfg = {
        "selected": "acry",
        "llm": {"provider": provider, "base_url": base, "model": model, **params},
        "llm_key": "unit-test",
    }
    res = client.put("/api/settings", json=cfg)
    assert res.status_code == 200, res.text


def chat(client, catalog):
    result = client.post("/api/characters/acry/chat", json={"text": "早安", "catalog": catalog.model_dump()})
    events = [json.loads(line) for line in result.text.splitlines()]
    assert events[-1] == {"type": "done"} and events[-2]["type"] == "behavior"
    text = "".join(e.get("text", "") for e in events if e["type"] == "delta")
    return text, events[-2]["value"], events


@pytest.mark.parametrize(
    "provider,suffix,route",
    [
        ("openai", "/v1", "/v1/chat/completions"),
        ("llama", "", "/v1/chat/completions"),
        ("llama", "/v1", "/v1/chat/completions"),
        ("ollama", "/api", "/api/chat"),
        ("ollama", "", "/api/chat"),
    ],
)
def test_providers_stream_and_remove_split_metadata(client, catalog, upstream, provider, suffix, route):
    base, seen = upstream
    switch(client, base + suffix, provider, "talk", temperature=0.53, max_tokens=500, context=5000)
    text, meta, events = chat(client, catalog)
    assert text == "晚上好呀。" and len(events) == 4
    assert meta["behavior"][0]["gesture"] == "wink" and meta["emotion"]["name"] == "happy"
    assert meta["speech_style"]["speed"] == 1.08
    path, auth, body = seen[0]
    assert path == route and auth == "Bearer unit-test"
    assert body["stream"] and "Tilt" in body["messages"][0]["content"]
    if provider == "ollama":
        assert body["options"] == {"num_ctx": 5000, "num_predict": 500, "temperature": 0.53}
    else:
        assert body["max_tokens"] == 500 and body["temperature"] == 0.53


@pytest.mark.parametrize(
    "model,expected",
    [
        ("envelope", "我在这里。"),
        ("plain", "hello@example.com"),
        ("reversed", "你回来啦。"),
        ("tagged", "看到了。"),
        ("reasoning", "我们走吧。"),
        ("only-action", None),
        ("bad-meta", "风很轻。"),
        ("unavailable", None),
        ("broken", None),
    ],
)
def test_recoverable_outputs(client, catalog, upstream, model, expected):
    switch(client, upstream[0] + "/v1", "openai", model)
    text, meta, events = chat(client, catalog)
    assert text and (text == expected if expected else events[0]["type"] == "warning")
    assert meta["behavior"] and "delete" not in str(meta)
    assert "unit-test" not in str(events) and "private content" not in str(events)
    assert len(upstream[1]) == 1
    assert client.get("/api/characters/acry").json()["history"][-1]["content"] == text


@pytest.mark.parametrize("model,result", [("curves-repair", "model"), ("curves-wrong", "fallback")])
def test_motion_bounded_correction(client, catalog, upstream, model, result):
    base, seen = upstream
    switch(client, base, "llama", model)
    res = client.post("/api/motion", json={"catalog": catalog.model_dump(), "prompt": "轻轻点头"}).json()
    assert res["source"] == result and len(seen) == 2
    assert res["motion"]["curves"][0]["parameter"] == "Tilt"
    assert "纠正" in seen[-1][2]["messages"][-1]["content"]
    assert seen[0][2]["response_format"]["type"] == "json_object"


def test_local_repairs_empty_dialogue_without_exposing_reasoning(client, catalog, monkeypatch):
    from backend.llm.providers import HTTPProvider

    calls = []

    async def stream(self, prompt, **kwargs):
        calls.append(prompt)
        if len(calls) == 1:
            yield '@@{"behavior":[{"gesture":"wink"}]}'
        else:
            yield "<think>not a reply</think>你好呀！"

    monkeypatch.setattr(HTTPProvider, "stream", stream)
    switch(client, "http://localhost", "local", "fake")
    text, meta, events = chat(client, catalog)
    assert len(calls) == 2 and text == "你好呀！"
    assert not any(e["type"] == "warning" for e in events)
    assert meta["behavior"][0]["gesture"] == "wink"


def test_remote_voice(client, upstream):
    base, seen = upstream
    cfg = {
        "selected": "acry",
        "speech": {"provider": "openai", "base_url": base + "/v1", "speed": 1.25},
        "speech_key": "voice-test",
    }
    assert client.put("/api/settings", json=cfg).status_code == 200
    res = client.post("/api/characters/acry/speech", json={"text": "测试", "speed": 0.8})
    assert res.content[:4] == b"RIFF"
    path, auth, data = seen[0]
    assert path == "/v1/audio/speech" and auth == "Bearer voice-test"
    personal = client.get("/api/characters/acry").json()["profile"]["voice"]["speed"]
    assert data["response_format"] == "wav" and data["speed"] == pytest.approx(1.25 * 0.8 * personal)


def test_viewer_context_opt_in(catalog):
    p = Profile(name="X", persona="测试角色")
    chat = Chat(text="你好", catalog=catalog, position=(0.31, -0.13), present=True, scene="自定义背景")
    cfg = Preferences(llm=Provider(provider="openai"))

    def query():
        return messages(p, [], chat, cfg)[0]["content"]

    assert "viewer" not in query() and "自定义背景" not in query()
    cfg.llm.vision = True
    assert "viewer" in query() and "自定义背景" in query()
    cfg.llm.vision = False
    cfg.llm.provider = "local"
    assert "viewer" in query() and "自定义背景" not in query()


async def test_resource_guard_prevents_launch(tmp_path, monkeypatch):
    from backend.llm import local

    fake = tmp_path / "model.gguf"
    fake.touch()
    monkeypatch.setattr(local, "find_runtime", lambda: (fake, {}))
    monkeypatch.setattr(local, "models", lambda: {"test": fake})
    monkeypatch.setattr(local, "available", lambda: Resources(9320, 900))
    engine = LocalEngine()
    with pytest.raises(RuntimeError, match="余量"):
        await engine.ensure("test", 4096)
    assert engine.process is None
    assert Resources(4000, 9999).tight() and Resources(9000, 2399).tight()
    assert not Resources(9000, None).tight(gpu=False)
    monkeypatch.setattr("backend.resources.LOCK", tmp_path / "lock")
    with ComputeLease(), pytest.raises(RuntimeError, match="另一个"):
        ComputeLease().acquire()
    with ComputeLease():
        pass


@pytest.mark.parametrize(
    "provider,base_path,route",
    [
        ("openai", "/v1", "/v1/models"),
        ("ollama", "/api", "/api/tags"),
        ("ollama", "", "/api/tags"),
        ("llama", "", "/v1/models"),
        ("llama", "/v1", "/v1/models"),
    ],
)
def test_model_discovery_is_user_initiated_and_does_not_persist(client, upstream, provider, base_path, route):
    base, seen = upstream
    switch(client, base + base_path, provider, "previous")
    body = {"provider": provider, "base_url": base + base_path + "/"}
    saved = client.post("/api/models", json=body)
    assert saved.status_code == 200 and saved.json()["key_set"]
    assert saved.json()["models"] == (
        ["local:8b", "local:3b"] if provider == "ollama" else ["chat-1", "chat-2"]
    )
    assert "unit-test" not in saved.text
    client.post("/api/models", json={**body, "llm_key": "temporary"})
    client.post("/api/models", json={**body, "llm_key": ""})
    assert seen == [(route, "Bearer unit-test", None), (route, "Bearer temporary", None), (route, None, None)]
    assert client.get("/api/state").json()["settings"]["llm"]["model"] == "previous"
    assert client.post("/api/models", json=body).json()["key_set"]
    assert seen[-1][1] == "Bearer unit-test"
    assert client.get("/api/models").status_code == 200


def test_discovery_does_not_forward_secrets_or_redirect(client, upstream):
    base, seen = upstream
    switch(client, base + "/v1", "openai", "previous")
    for path in ["redirect", "unauthorized", "bad", "large"]:
        response = client.post("/api/models", json={"provider": "openai", "base_url": base + "/" + path})
        assert response.status_code == 422 and "unit-test" not in response.text
    assert len(seen) == 4 and all(row[1] is None for row in seen)
    for provider in ["local", "mock", "other"]:
        assert client.post("/api/models", json={"provider": provider, "base_url": base}).status_code == 422
    assert len(seen) == 4
