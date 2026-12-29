"""Explicit, loopback-only VMC input for an authenticated Studio session."""

from __future__ import annotations

import asyncio
import math
import struct
from time import monotonic

from fastapi import FastAPI, WebSocket, WebSocketDisconnect

STALE = 0.45
BONES = {
    name: name[0].lower() + name[1:]
    for name in ("Hips", "Spine", "Chest", "UpperChest", "Neck", "Head", "Jaw")
}
for side in ("Left", "Right"):
    for part in ("Eye", "Shoulder", "UpperArm", "LowerArm", "Hand", "UpperLeg", "LowerLeg", "Foot", "Toes"):
        BONES[side + part] = side.lower() + part
    for finger in ("Thumb", "Index", "Middle", "Ring", "Little"):
        for joint in ("Proximal", "Intermediate", "Distal"):
            # Unity HumanBodyBones names the first thumb joint "Proximal".
            vrm = {"Proximal": "Metacarpal", "Intermediate": "Proximal"}.get(joint, joint)
            BONES[side + finger + joint] = side.lower() + finger + (vrm if finger == "Thumb" else joint)
EXPRESSIONS = {
    name.lower(): name
    for name in (
        "happy",
        "angry",
        "sad",
        "relaxed",
        "surprised",
        "neutral",
        "aa",
        "ih",
        "ou",
        "ee",
        "oh",
        "blink",
        "blinkLeft",
        "blinkRight",
        "lookUp",
        "lookDown",
        "lookLeft",
        "lookRight",
    )
}
EXPRESSIONS.update(
    {
        "joy": "happy",
        "sorrow": "sad",
        "fun": "relaxed",
        "a": "aa",
        "i": "ih",
        "u": "ou",
        "e": "ee",
        "o": "oh",
        "blink_l": "blinkLeft",
        "blink_r": "blinkRight",
        "eyeblinkleft": "blinkLeft",
        "eyeblinkright": "blinkRight",
        "jawopen": "aa",
    }
)


TRACKERS = {"/VMC/Ext/" + device + "/Pos" + suffix for device in ("Hmd", "Con") for suffix in ("", "/Local")}


def _string(data: bytes, offset: int) -> tuple[str, int]:
    end = data.index(0, offset, offset + 129)
    aligned = (end + 4) & ~3
    if aligned > len(data) or any(data[end:aligned]):
        raise ValueError("Invalid OSC padding")
    return data[offset:end].decode("utf-8"), aligned


def _messages(data: bytes, depth: int = 0):
    """Accept only the subset of OSC needed for poses. No remote control or file names."""
    if not data or len(data) % 4 or depth > 4:
        raise ValueError("Invalid OSC packet")
    if data.startswith(b"#bundle\0"):
        if len(data) < 16:
            raise ValueError("Missing OSC timetag")
        pos = 16
        while pos < len(data):
            n = struct.unpack_from(">I", data, pos)[0]
            pos += 4
            if n == 0 or pos + n > len(data):
                raise ValueError("Invalid OSC bundle")
            yield from _messages(data[pos : pos + n], depth + 1)
            pos += n
        return
    if not data.startswith(b"/VMC/Ext/"):
        return
    path, pos = _string(data, 0)
    if path == "/VMC/Ext/Blend/Apply":
        yield "commit", None, None
        return
    if path not in TRACKERS and path not in ("/VMC/Ext/Bone/Pos", "/VMC/Ext/Blend/Val"):
        return
    tags, pos = _string(data, pos)
    if path == "/VMC/Ext/Blend/Val":
        if tags != ",sf":
            return
        label, pos = _string(data, pos)
        value = struct.unpack_from(">f", data, pos)[0]
        mapped = EXPRESSIONS.get(label.lower())
        if mapped and math.isfinite(value):
            yield "expression", mapped, max(0.0, min(value, 1.0))
    elif tags == ",sfffffff":
        label, pos = _string(data, pos)
        bone = BONES.get(label)
        if path not in TRACKERS and not bone:
            return
        x, y, z, qx, qy, qz, qw = values = struct.unpack_from(">7f", data, pos)
        if not all(map(math.isfinite, values)):
            return
        length = math.hypot(qx, qy, qz, qw)
        if length < 1e-6:
            return
        # Unity left-handed (+Z forward) to VRM 1 right-handed (+Z forward) reflects X.
        rotation = [qx / length, -qy / length, -qz / length, qw / length]
        if path in TRACKERS:
            if max(abs(x), abs(y), abs(z)) > 1000:
                return
            device = "hmd" if "/Hmd/" in path else "controller"
            yield device, (path.endswith("/Local"), label), {"position": [-x, y, z], "rotation": rotation}
            return
        yield "bone", bone, rotation
        if bone == "hips":
            yield "hips", None, (-x, y, z)


class Receiver(asyncio.DatagramProtocol):
    """One bounded latest-value cache. Stale bones expire independently."""

    def __init__(self):
        self.joints = {}
        self.pending = {}
        self.expressions = {}
        self.devices = {False: {}, True: {}}
        self.serials = {False: {}, True: {}}
        self.hip_origin = None
        self.hips = None
        self.changed = False

    def datagram_received(self, data: bytes, addr):
        if addr[0] != "127.0.0.1" or len(data) > 32768:
            return
        try:
            messages = list(_messages(data))
        except (ValueError, struct.error):
            return
        now = monotonic()
        for op, name, value in messages:
            if op == "expression":
                self.pending[name] = (now, value)
                continue
            if op == "commit":
                self.expressions.update(self.pending)
                self.pending.clear()
            elif op == "bone":
                self.joints[name] = (now, value)
            elif op in {"hmd", "controller"}:
                raw, label = name
                devices = self.devices[raw]
                if op == "hmd":
                    devices["head"] = (now, value)
                else:
                    # Keep device serials local, retaining initial handedness across crossed wrists.
                    serials = self.serials[raw]
                    side = next((key for key, id_ in serials.items() if id_ == label), None)
                    if side is None:
                        if "left" in label.lower() or "right" in label.lower():
                            side = "left" if "left" in label.lower() else "right"
                        else:
                            head = devices.get("head")
                            cx = head[1]["position"][0] if head else 0
                            side = "left" if value["position"][0] > cx else "right"
                            if side in devices and now - devices[side][0] < STALE:
                                side = "left" if side == "right" else "right"
                        serials[side] = label
                    devices[side] = (now, value)
            elif op == "hips":
                if not self.hips or now - self.hips[0] > STALE:
                    self.hip_origin = value
                self.hips = now, [max(-2.0, min(2.0, x - y)) for x, y in zip(value, self.hip_origin)]
            self.changed = True

    def sample(self):
        if not self.changed:
            return None
        self.changed = False
        cutoff = monotonic() - STALE
        bones = {k: v for k, (t, v) in self.joints.items() if t >= cutoff}
        trackers = {}
        # Local and scaled poses use different units. Never mix them in one solver.
        for group in (self.devices[True], self.devices[False]):
            if "head" in group and group["head"][0] >= cutoff:
                trackers = {key: value for key, (t, value) in group.items() if t >= cutoff}
                break
        expressions = {k: v for k, (t, v) in self.expressions.items() if t >= cutoff}
        if not bones and not expressions and not trackers:
            return None
        frame = {"bones": bones}
        if trackers:
            frame["trackers"] = trackers
        if expressions:
            frame["expressions"] = expressions
        if self.hips and self.hips[0] >= cutoff:
            frame["hips"] = self.hips[1]
        return frame


def register_vmc(app: FastAPI, authenticated, same_origin):
    """Only one authenticated, local Studio may own the capture port."""
    owner = False

    @app.websocket("/api/vmc/{port}")
    async def stream(ws: WebSocket, port: int):
        nonlocal owner
        if not same_origin(ws.headers) or not authenticated(ws) or not 1024 <= port <= 65535:
            await ws.close(4403)
            return
        await ws.accept()
        if owner:
            await ws.close(4409)
            return
        owner = True
        transport = reader = None
        try:
            try:
                transport, protocol = await asyncio.get_running_loop().create_datagram_endpoint(
                    Receiver, local_addr=("127.0.0.1", port)
                )
            except OSError:
                await ws.close(4409)
                return
            await ws.send_json({"type": "ready"})
            # This endpoint sends only. Any client message also stops collection.
            reader = asyncio.create_task(ws.receive())
            while not reader.done():
                await asyncio.wait([reader], timeout=1 / 30)
                if reader.done():
                    break
                sample = protocol.sample()
                if sample:
                    await ws.send_json(sample)
        except (WebSocketDisconnect, OSError):
            pass
        finally:
            if transport:
                transport.close()
            if reader:
                reader.cancel()
                await asyncio.gather(reader, return_exceptions=True)
            owner = False
