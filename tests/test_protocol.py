import asyncio

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.protocol.frames import HEADER, header
from backend.protocol.hub import Client, Hello
from backend.protocol.pose import PoseEvent


def packet(seq=42, pixels=b"\xf8\x00\x07\xe0", kind=2, flags=0):
    return HEADER.pack(b"ACRY", 1, kind, flags, seq, 2, 1, 0x0102030405060708, len(pixels)) + pixels


def test_wire_network_order():
    assert packet().hex() == "41435259010200000000002a00020001010203040506070800000004f80007e0"
    assert header(packet()) == (42, 2, 1, 2, 0x0102030405060708)
    assert header(packet(seq=0xFFFFFFFF, kind=1, pixels=b"\xff\xd8abc"))[0] == 0xFFFFFFFF
    assert header(packet(kind=3, pixels=b"\x89PNG\r\n\x1a\nxx"))[3] == 3


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"x" + packet()[1:],
        packet()[:-1],
        packet() + b"a",
        packet(flags=1),
        packet(pixels=b"\0" * 5),
        packet(kind=0),
        packet(kind=1),
        packet(kind=3),
    ],
)
def test_invalid_packets(data):
    with pytest.raises(ValueError):
        header(data)


def test_gateway_isolation_and_pairing(client, app):
    initial = client.get("/api/display").json()
    assert initial["device_count"] == 0 and initial["lan"] is False and initial["urls"] == []
    assert client.get("/terminal/").status_code == 200
    with TestClient(app.state.gateway.app) as terminal:
        assert terminal.get("/").status_code == 200
        for path in (
            "/lab.html",
            "/lab.css",
            "/lab.js",
            "/wire.js",
            "/receiver.js",
            "/panels.js",
            "/waveshare.json",
            "/paper.js",
        ):
            assert terminal.get(path).status_code == 200
        assert terminal.get("/esp32_qemu/run.py").status_code == 404
        assert terminal.get("/api/state").status_code == 404
        assert terminal.get("/api/display").status_code == 404
        assert terminal.get("/api/sdk/core.js").status_code == 404
    with client.websocket_connect("/terminal/ws") as ws:
        ws.send_json({"type": "hello", "version": 1, "code": "bad"})
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
        assert e.value.code == 4403
    assert client.post("/api/display/rotate").json()["code"] != initial["code"]


def test_end_to_end_ack_latest_and_touch(client):
    code = client.get("/api/display").json()["code"]
    with client.websocket_connect("/api/host", headers={"cookie": "acrybit_session=test-session"}) as host:
        assert host.receive_json()["frames"] == 0
        with client.websocket_connect("/terminal/ws") as dev:
            dev.send_json(
                {
                    "type": "hello",
                    "version": 1,
                    "code": code,
                    "display": {"width": 240, "height": 320, "fps": 10},
                }
            )
            welcome = dev.receive_json()
            assert welcome["host"] and welcome["display"]["fps"] == 10
            assert host.receive_json()["frames"] == 1
            host.send_bytes(packet(1))
            assert dev.receive_bytes() == packet(1)
            dev.send_json({"type": "ack", "seq": 8})
            for i in range(2, 10):
                host.send_bytes(packet(i))
            # A control message after all frames is a deterministic barrier on this socket.
            host.send_json({"type": "capabilities", "gestures": ["nod"]})
            assert dev.receive_json()["type"] == "capabilities"
            dev.send_json({"type": "ack", "seq": 1})
            assert dev.receive_bytes() == packet(9)
            dev.send_json({"type": "ping", "at": 100})
            result = dev.receive_json()
            assert result["type"] == "pong" and result["at"] == 100 and result["dropped"] == 7
            event = {"type": "touch", "x": 0.24, "y": 0.66}
            dev.send_json(event)
            assert host.receive_json() == event
            assert client.get("/api/display").json()["device_count"] == 1
        assert host.receive_json()["frames"] == 0


def test_session_framing_follows_host_and_paired_displays(client):
    initial = client.get("/api/display").json()
    hello = {"type": "hello", "version": 1, "code": initial["code"]}
    upper = {"type": "framing", "view": "upper"}
    full = {"type": "framing", "view": "full"}
    with client.websocket_connect("/api/host", headers={"cookie": "acrybit_session=test-session"}) as host:
        assert host.receive_json()["view"] == "full"
        with client.websocket_connect("/terminal/ws") as first:
            first.send_json(hello)
            assert first.receive_json()["view"] == "full"
            assert host.receive_json()["frames"] == 1
            first.send_json(upper)
            assert host.receive_json()["view"] == "upper"
            assert first.receive_json() == upper
            with client.websocket_connect("/terminal/ws") as second:
                second.send_json(hello)
                assert second.receive_json()["view"] == "upper"
                assert host.receive_json()["frames"] == 2
                host.send_json(full)
                assert host.receive_json()["view"] == "full"
                assert first.receive_json() == second.receive_json() == full
                second.send_json({"type": "framing", "view": "invalid"})
                with pytest.raises(WebSocketDisconnect):
                    second.receive_json()
                assert host.receive_json()["view"] == "full"
    assert client.get("/api/display").json()["display"] == initial["display"]


def pose():
    rotation = {"yaw": 0.4, "pitch": -1, "roll": 0}
    return {
        "type": "pose",
        "timestamp": 1700000000000,
        "state": "reacting",
        "gestures": ["nod", "wink"],
        "expressions": ["happy", "sad"],
        "pose": {
            "head": rotation,
            "body": rotation,
            "gaze": {"x": 0.4, "y": 0.5},
            "eyes": {"left_open": 0, "right_open": 1, "smile": 0.65},
            "brows": {"left": -1, "right": 0.4, "angle": -0.25},
            "mouth": {"open": 0.5, "form": 0.2},
            "breath": 0.7,
        },
    }


def test_negotiation_filtered_pose_and_button(client):
    code = client.get("/api/display").json()["code"]
    with client.websocket_connect("/api/host", headers={"cookie": "acrybit_session=test-session"}) as host:
        host.receive_json()
        with client.websocket_connect("/terminal/ws") as dev:
            dev.send_json(
                {
                    "type": "hello",
                    "version": 1,
                    "code": code,
                    "mode": "pose",
                    "gestures": ["nod", "wave"],
                    "expressions": ["happy"],
                }
            )
            assert dev.receive_json()["type"] == "welcome"
            demand = host.receive_json()
            assert demand["frames"] == 0 and demand["poses"] == 1
            host.send_json(
                {"type": "capabilities", "gestures": ["nod", "wink"], "expressions": ["happy", "sad"]}
            )
            assert dev.receive_json() == {
                "type": "capabilities",
                "gestures": ["nod"],
                "expressions": ["happy"],
            }
            bad = pose()
            bad["pose"]["mouth"]["open"] = -0.2
            with pytest.raises(ValueError):
                PoseEvent.model_validate(bad)
            host.send_json(bad)
            host.send_json(pose())
            got = dev.receive_json()
            assert got["type"] == "pose" and got["version"] == 1
            assert got["pose"]["mouth"]["open"] == 0.5
            assert got["gestures"] == ["nod"] and got["expressions"] == ["happy"]
            dev.send_json({"type": "button", "button": "stop"})
            assert host.receive_json() == {"type": "button", "button": "stop"}


async def test_bounded_queue_before_sender_launch():
    client = Client(None, Hello(type="hello", version=1, code="A"))
    for n in range(250):
        client.push(packet(n))
    assert client.queue.qsize() == 1 and client.dropped == 249
    assert header(await asyncio.wait_for(client.queue.get(), 0.25))[0] == 249


def test_owner_display_options_survive_restart_but_pairing_is_ephemeral(tmp_path):
    from backend.main import create_app

    params = {"width": 272, "height": 480, "format": "jpeg", "quality": 0.75, "fps": 11}
    app = create_app(tmp_path, token="owner")
    with TestClient(app, cookies={"acrybit_session": "owner"}) as first:
        saved = first.put("/api/display", json=params).json()
        assert saved["display"] == params
        app.state.gateway.hub.options.fps = 24
    with TestClient(create_app(tmp_path, token="next"), cookies={"acrybit_session": "next"}) as second:
        restored = second.get("/api/display").json()
        assert restored["display"] == params
        assert restored["code"] != saved["code"]
        assert not restored["lan"] and not restored["device_count"]


def test_device_preset_is_temporary_and_follow_restores_host(client):
    owner = {"width": 288, "height": 384, "fps": 9, "format": "png", "quality": 0.8}
    config = client.put("/api/display", json=owner).json()
    hello = {"type": "hello", "version": 1, "code": config["code"]}
    with client.websocket_connect("/terminal/ws") as device:
        device.send_json({**hello, "display": {"width": 480, "height": 800, "fps": 24}})
        assert device.receive_json()["display"]["width"] == 480
        with client.websocket_connect("/terminal/ws") as second:
            second.send_json(hello)
            assert second.receive_json()["display"]["width"] == 480
        assert client.get("/api/display").json()["display"]["width"] == 480
    released = client.get("/api/display").json()
    assert released["device_count"] == 0
    assert released["display"] == owner
    with client.websocket_connect("/terminal/ws") as follow:
        follow.send_json(hello)
        assert follow.receive_json()["display"] == owner
