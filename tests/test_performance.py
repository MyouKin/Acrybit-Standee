"""Windowless VRM, clip storage and local OSC transport checks. No real cameras or headsets."""

import io
import json
import socket
import struct
import zipfile

import pytest
from starlette.websockets import WebSocketDisconnect

from backend.protocol.vmc import Receiver


def model(png, version, external=False):
    names = ["hips", "spine", "head"]
    bones = {name: {"node": n} for n, name in enumerate(names)}
    if version == 1:
        extension = {"VRMC_vrm": {"meta": {"thumbnailImage": 0}, "humanoid": {"humanBones": bones}}}
    else:
        extension = {
            "VRM": {
                "meta": {"texture": 0},
                "humanoid": {"humanBones": [{"bone": k, **v} for k, v in bones.items()]},
            }
        }
    doc = {
        "asset": {"version": "2.0"},
        "extensions": extension,
        "nodes": [{} for _ in names],
        "meshes": [{"primitives": []}],
        "accessors": [],
        "buffers": [{"byteLength": len(png)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(png)}],
        "textures": [{"source": 0}],
        "images": [{"bufferView": 0, "mimeType": "image/png"}],
    }
    if external:
        doc["images"][0]["uri"] = "https://invalid.example/asset.png"
    raw = json.dumps(doc).encode()
    raw += b" " * (-len(raw) % 4)
    binary = png + b"\0" * (-len(png) % 4)
    return (
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(raw) + len(binary), len(raw), b"JSON")
        + raw
        + struct.pack("<I4s", len(binary), b"BIN\0")
        + binary
    )


def test_vrm_local_import_and_private_assets(client, png):
    def upload(data, name="demo.vrm"):
        return client.post("/api/import", files={"files": (name, data, "model/gltf-binary")})

    sample = model(png, 0)
    result = upload(sample)
    assert result.status_code == 200, result.text
    ch = result.json()
    assert ch["kind"] == "vrm" and ch["preview"] == "original.png"
    endpoint = "/api/characters/" + ch["id"] + "/asset/"
    assert client.get(endpoint + ch["model"]).content == sample
    assert client.get(endpoint + ch["preview"]).content.startswith(b"\x89PNG")
    assert upload(sample, "second.vrm").json()["reused"]
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("角色/new.vrm", model(png, 1))
    assert upload(archive.getvalue(), "new.zip").json()["kind"] == "vrm"
    assert upload(model(png, 0, True)).status_code == 422
    assert upload(sample[:-1]).status_code == 422
    client.cookies.clear()
    assert client.get(endpoint + ch["model"]).status_code == 401


def test_numeric_library_roundtrip_and_limits(client):
    endpoint = "/api/performances"
    first = {"t": 0, "pose": {"head.yaw": -0.7}, "bones": {"head": [0, 0, 0, 1]}, "expressions": {"happy": 1}}
    last = {"t": 791, "poses": {}}
    clip = {"format": "acrybit.motion/1", "name": "我的动作", "source": "vrm", "frames": [first, last]}
    for frame in (
        last,
        dict(first, t=0),
        dict(first, t=120001),
        dict(first, t=1, video="no"),
        dict(first, t=1, bones={"head": [1, 1, 1, 1]}),
        dict(first, t=1, pose={"badkey": 0.2}),
        dict(first, t=1, expressions={"__proto__": 1}),
        dict(first, t=1, peace=1),
    ):
        assert client.post(endpoint, json={**clip, "frames": [first, frame]}).status_code == 422
    assert client.get(endpoint).json() == []
    clip["frames"][1] = {"t": 791, "parameters": {"ParamAngleX": -12}, "peace": True}
    response = client.post(endpoint, json=clip)
    assert response.status_code == 200, response.text
    info = response.json()
    assert info["duration"] == 791
    assert client.get(endpoint).json() == [info]
    uri = endpoint + "/" + info["id"]
    assert client.get(uri).json() == clip
    assert client.delete(uri).json() == {"ok": True}
    assert client.get(uri).status_code == 404
    client.cookies.clear()
    assert client.get(endpoint).status_code == client.post(endpoint, json=clip).status_code == 401


def osc(*fields):
    result = b""
    for s in fields:
        if isinstance(s, str):
            raw = s.encode() + b"\0"
            result += raw + b"\0" * (-len(raw) % 4)
        else:
            result += struct.pack(">f", s)
    return result


def bundle(*datagrams):
    return b"#bundle\0" + bytes(8) + b"".join(struct.pack(">I", len(d)) + d for d in datagrams)


def test_vmc_tracking_expires_and_does_not_relay_serial_numbers(monkeypatch):
    clock = [100.0]
    monkeypatch.setattr("backend.protocol.vmc.monotonic", lambda: clock[0])
    r = Receiver()
    a = ("127.0.0.1", 39539)
    head = osc("/VMC/Ext/Hmd/Pos/Local", ",sfffffff", "serial123", 0, 1.66, 0, 0, 0, 0, 1)
    hand = osc("/VMC/Ext/Con/Pos/Local", ",sfffffff", "serial545", -0.41, 1.31, 0.31, 0, 0, 0, 1)
    r.datagram_received(head, ("192.168.0.1", 0))
    r.datagram_received(head[:-1], a)
    assert r.sample() is None
    r.datagram_received(bundle(head, hand), a)
    frame = r.sample()
    assert set(frame["trackers"]) == {"head", "left"}
    assert "serial" not in json.dumps(frame)
    clock[0] += 0.6
    r.datagram_received(osc("/VMC/Ext/Blend/Val", ",sf", "Joy", 1.2), a)
    assert r.sample() is None
    r.datagram_received(osc("/VMC/Ext/Blend/Apply", ","), a)
    assert r.sample() == {"expressions": {"happy": 1}, "bones": {}}


def test_authenticated_vmc_udp_socket_and_rejection(client):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    url = "/api/vmc/" + str(port)
    cookie = {"cookie": "acrybit_session=test-session"}
    with (
        pytest.raises(WebSocketDisconnect),
        client.websocket_connect(url, headers={**cookie, "origin": "https://invalid.example"}),
    ):
        pass
    with client.websocket_connect(url, headers=cookie) as ws:
        assert ws.receive_json() == {"type": "ready"}
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
            sender.sendto(
                bundle(
                    osc("/VMC/Ext/Bone/Pos", ",sfffffff", "Head", 0, 0, 0, 0, 0.6, 0, 0.8),
                    osc("/VMC/Ext/Blend/Val", ",sf", "A", 0.625),
                    osc("/VMC/Ext/Blend/Apply", ","),
                ),
                ("127.0.0.1", port),
            )
        pose = ws.receive_json()
        assert pose["bones"]["head"] == pytest.approx([0, -0.6, 0, 0.8])
        assert pose["expressions"] == {"aa": 0.625}
