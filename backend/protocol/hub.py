from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
import secrets
import time
import zlib
from dataclasses import dataclass, field
from typing import Literal

from fastapi import WebSocket, WebSocketDisconnect
from pydantic import Field

from backend.config import ID, Schema
from backend.protocol.frames import VERSION, Display, header
from backend.protocol.pose import Label, PoseEvent
from backend.protocol.serial_p4 import FOREGROUND_SIZE, can_peace, valid_adjustment, valid_local


class Hello(Schema):
    type: Literal["hello"]
    version: Literal[1]
    code: str = Field(max_length=100)
    mode: Literal["frames", "pose"] = "frames"
    display: Display | None = None
    gestures: list[Label] = Field(default_factory=list, max_length=64)
    expressions: list[Label] = Field(default_factory=list, max_length=64)


class Button(Schema):
    type: Literal["button"]
    button: Literal["tap", "stop"]


class Framing(Schema):
    type: Literal["framing"]
    view: Literal["full", "upper"]


class HostFraming(Framing):
    upper_only: bool | None = Field(default=None, strict=True)
    character: str = Field(default="", pattern=ID)


class Touch(Schema):
    type: Literal["touch"]
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


@dataclass(eq=False)
class Client:
    socket: WebSocket
    hello: Hello
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=1))
    ready: asyncio.Event = field(default_factory=asyncio.Event)
    in_flight: int | None = None
    dropped: int = 0
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def transmit(self, value):
        async with asyncio.timeout(8), self.send_lock:
            if isinstance(value, bytes):
                await self.socket.send_bytes(value)
            else:
                await self.socket.send_json(value)

    def push(self, value):
        if self.queue.full():
            self.queue.get_nowait()
            self.dropped += 1
        self.queue.put_nowait(value)

    async def send_frames(self):
        self.ready.set()
        while True:
            # Bound both the server queue and the amount sent into OS buffers.
            await asyncio.wait_for(self.ready.wait(), 8)
            value = await self.queue.get()
            if isinstance(value, bytes):
                self.in_flight = header(value)[0]
                self.ready.clear()
            await self.transmit(value)


class DisplayHub:
    def __init__(self):
        self.code = secrets.token_hex(6).upper()
        self.host: WebSocket | None = None
        self.p4: asyncio.Queue[bytes] | None = None
        self.p4_local = ""
        self.p4_panel: dict | None = None
        self.p4_motion: bytes | None = None
        self.p4_action: bytes | None = None
        self.p4_save: tuple[bytes, WebSocket] | None = None
        self.p4_preview: tuple[bytes, WebSocket] | None = None
        self.p4_snapshot: WebSocket | None = None
        self.p4_rear = False
        self.p4_snapshot_after = 0.0
        self.p4_resident = False
        self.clients: set[Client] = set()
        self.owner_display = Display()
        self.options = self.owner_display.model_copy()
        self.view = "full"
        self.upper_only = False
        self.host_portrait = ""
        self.capabilities = {"gestures": [], "expressions": []}
        self.lock = asyncio.Lock()

    def configure(self, display: Display):
        self.owner_display = display
        self.options = display.model_copy()

    def info(self):
        return {
            "code": self.code,
            "device_count": len(self.clients) + int(self.p4 is not None),
            "display": self.options.model_dump(),
            "dropped": sum(c.dropped for c in self.clients),
        }

    async def adjustment_result(self, owner, frame, ok):
        await self.send_host({"type": "p4cfg", "crc": zlib.crc32(frame[4:]), "ok": ok}, owner=owner)

    async def adjust(self, ws, frame):
        if self.p4 is None or not self.p4_local or not valid_adjustment(frame, self.p4_panel):
            await self.adjustment_result(ws, frame, False)
            return
        if frame[7]:
            if self.p4_save:
                await self.adjustment_result(ws, frame, False)
                return
            self.p4_save = (frame, ws)
            self.p4_preview = None
        else:
            self.p4_preview = (frame, ws)
        if self.p4.empty():
            self.p4.put_nowait(b"")

    async def send_host(self, event, *, owner=None):
        async with self.lock:
            if self.host and (owner is None or owner is self.host):
                with contextlib.suppress(RuntimeError, WebSocketDisconnect, OSError):
                    if isinstance(event, bytes):
                        await asyncio.wait_for(self.host.send_bytes(event), 0.4)
                    else:
                        await self.host.send_json(event)

    async def request_snapshot(self, ws, frame):
        if (
            frame not in (b"P4PV", b"P4BG")
            or not self.p4_resident
            or self.p4 is None
            or not self.p4_local
            or not self.p4_panel
            or not self.p4_panel.get("preview")
            or (frame == b"P4BG" and not self.p4_panel.get("rear_preview"))
            or self.p4_panel["asleep"]
            or self.p4_snapshot is not None
            or time.monotonic() < self.p4_snapshot_after
        ):
            await self.send_host(b"P4PV", owner=ws)
            return
        self.p4_snapshot = ws
        self.p4_rear = frame == b"P4BG"
        if self.p4.empty():
            self.p4.put_nowait(b"")

    async def finish_snapshot(self, owner, jpeg=b""):
        if self.p4_snapshot is owner:
            self.p4_snapshot = None
            await self.send_host(b"P4PV" + jpeg, owner=owner)

    async def demand(self):
        await self.send_host(
            {
                "type": "demand",
                "p4": self.p4 is not None,
                "p4_local": self.p4_local,
                "p4_panel": self.p4_panel,
                "frames": sum(c.hello.mode == "frames" for c in self.clients),
                "poses": sum(c.hello.mode == "pose" for c in self.clients),
                "display": self.options.model_dump(),
                "view": self.view,
                "upper_only": self.upper_only,
            }
        )

    async def change_view(self, event, *, host=False):
        # The shared frame stream has one composition. Never write a device action to user preferences.
        framing = (HostFraming if host else Framing).model_validate(event)
        locked = self.upper_only
        if isinstance(framing, HostFraming) and framing.upper_only is not None:
            self.upper_only = framing.upper_only
            self.host_portrait = framing.character
        view = "upper" if self.upper_only else framing.view
        if view == self.view and locked == self.upper_only:
            return
        self.view = view
        await self.demand()
        state = {"type": "framing", "view": self.view}
        if self.upper_only:
            state["upper_only"] = True
        for c in list(self.clients):
            if c.hello.mode == "frames":
                with contextlib.suppress(TimeoutError, WebSocketDisconnect, RuntimeError, OSError):
                    await c.transmit(state)

    async def reset(self):
        self.code = secrets.token_hex(6).upper()
        previous = list(self.clients)
        self.clients.clear()
        self.options = self.owner_display.model_copy()
        for c in previous:
            with contextlib.suppress(RuntimeError, WebSocketDisconnect, OSError):
                await c.socket.close(4001)
        await self.demand()

    def shared(self, hello: Hello):
        return {
            key: sorted(set(values).intersection(getattr(hello, key)))
            for key, values in self.capabilities.items()
        }

    async def receive_host(self, ws: WebSocket):
        await ws.accept()
        old, self.host = self.host, ws
        if old:
            with contextlib.suppress(RuntimeError):
                await old.close(4000)
        await self.demand()
        try:
            while self.host is ws:
                msg = await ws.receive()
                if self.host is not ws or msg["type"] == "websocket.disconnect":
                    break
                if (frame := msg.get("bytes")) is not None:
                    if frame.startswith((b"P4PV", b"P4BG")):
                        await self.request_snapshot(ws, frame)
                        continue
                    if frame.startswith(b"P4CF"):
                        await self.adjust(ws, frame)
                        continue
                    if frame.startswith((b"P4PS", b"P4UI")):
                        if self.p4 is not None and self.p4_panel is not None:
                            if frame[:4] == b"P4PS" and len(frame) == 28 and self.p4_local:
                                self.p4_motion = frame[4:]
                            elif (
                                frame[:4] == b"P4UI"
                                and len(frame) == 5
                                and frame[4] & 3 != 3
                                and (not frame[4] & 128 or frame[4] & 64)
                                and (not frame[4] & 64 or can_peace(self.p4_panel))
                            ):
                                # Preserve wake requests and the latest explicit pose across panel edits.
                                flags = frame[4]
                                if self.p4_action:
                                    flags |= self.p4_action[0] & 32
                                    if not flags & 64:
                                        flags |= self.p4_action[0] & 192
                                self.p4_action = bytes([flags])
                            else:
                                continue
                            # Motion is lossy. It must never evict calibration or a view change.
                            if self.p4.empty():
                                self.p4.put_nowait(b"")
                        continue
                    if frame.startswith((b"P4FG", b"P4LC")):
                        valid = (frame[:4] == b"P4FG" and len(frame) == FOREGROUND_SIZE) or (
                            self.p4_local and valid_local(frame, self.p4_panel)
                        )
                        if self.p4 is not None and valid:
                            if self.p4.full():
                                self.p4.get_nowait()
                            self.p4.put_nowait(frame)
                        continue
                    header(frame)
                    for c in self.clients:
                        if c.hello.mode == "frames":
                            c.push(frame)
                elif (raw := msg.get("text")) and len(raw) < 16000:
                    event = json.loads(raw)
                    if event["type"] == "framing":
                        await self.change_view(event, host=True)
                    elif event["type"] == "capabilities":
                        self.capabilities = {
                            key: [v for v in event.get(key, []) if isinstance(v, str) and 0 < len(v) <= 180][
                                :128
                            ]
                            for key in ("gestures", "expressions")
                        }
                        for c in list(self.clients):
                            with contextlib.suppress(
                                TimeoutError, WebSocketDisconnect, RuntimeError, OSError
                            ):
                                await c.transmit({"type": "capabilities", **self.shared(c.hello)})
                    elif event["type"] == "pose":
                        try:
                            pose = PoseEvent.model_validate(event).model_dump(exclude_none=True)
                        except ValueError:
                            continue
                        for c in self.clients:
                            if c.hello.mode == "pose":
                                common = self.shared(c.hello)
                                active = {
                                    key: [name for name in pose[key] if name in allowed]
                                    for key, allowed in common.items()
                                }
                                c.push({**pose, "version": VERSION, **active})
        except (WebSocketDisconnect, RuntimeError, KeyError, ValueError, TypeError, OSError):
            pass
        finally:
            if self.p4_snapshot is ws:
                self.p4_snapshot = None
            if self.p4_preview and self.p4_preview[1] is ws:
                self.p4_preview = None
            if self.host is ws:
                self.host = None

    async def commands(self, client: Client):
        last_touch = 0.0
        last_view = 0.0
        while client in self.clients:
            raw = await asyncio.wait_for(client.socket.receive_text(), timeout=25)
            if len(raw) > 2048:
                break
            event = json.loads(raw)
            kind = event["type"]
            if kind == "ack" and client.in_flight is not None and event.get("seq") == client.in_flight:
                client.in_flight = None
                client.ready.set()
            elif kind == "ping":
                await client.transmit(
                    {
                        "type": "pong",
                        "at": event.get("at"),
                        "server": int(time.time() * 1000),
                        "host": bool(self.host),
                        "dropped": client.dropped,
                    }
                )
            elif kind == "framing" and client.hello.mode == "frames" and client in self.clients:
                # Rate-limit changes without dropping the last view selected by the user.
                await asyncio.sleep(max(0, last_view + 0.1 - time.monotonic()))
                if client in self.clients:
                    await self.change_view(event)
                    last_view = time.monotonic()
            elif kind in ("touch", "button") and time.monotonic() - last_touch > 0.14:
                validated = (Touch if kind == "touch" else Button).model_validate(event)
                await self.send_host(validated.model_dump())
                last_touch = time.monotonic()

    async def receive_device(self, ws: WebSocket):
        await ws.accept()
        client = None
        tasks = []
        try:
            raw = await asyncio.wait_for(ws.receive_text(), timeout=5)
            if len(raw) > 4096:
                raise ValueError
            hello = Hello.model_validate_json(raw)
            if (
                not hmac.compare_digest(hello.code.strip().upper().encode(), self.code.encode())
                or len(self.clients) >= 6
            ):
                await asyncio.sleep(0.4)
                await ws.close(4403)
                return
            if (
                hello.mode == "frames"
                and hello.display
                and not any(c.hello.mode == "frames" for c in self.clients)
            ):
                self.options = hello.display
            client = Client(ws, hello)
            self.clients.add(client)
            await client.transmit(
                {
                    "type": "welcome",
                    "version": VERSION,
                    "display": self.options.model_dump(),
                    "view": self.view,
                    "upper_only": self.upper_only,
                    "host": bool(self.host),
                    **self.shared(hello),
                }
            )
            await self.demand()
            tasks = [asyncio.create_task(client.send_frames()), asyncio.create_task(self.commands(client))]
            # A client which never ACKs cannot retain a slot by sending only heartbeats.
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except (WebSocketDisconnect, ValueError, TypeError, KeyError, TimeoutError, RuntimeError, OSError):
            pass
        finally:
            # Cancellation can interrupt even a cleanup await. Release the display
            # slot and restore the owner preset before yielding to a new hello.
            if client:
                self.clients.discard(client)
                if not any(c.hello.mode == "frames" for c in self.clients):
                    self.options = self.owner_display.model_copy()
            for task in tasks:
                task.cancel()
            # ASGI can cancel this handler while we drain the reader/writer. Schedule
            # the host notification before yielding so the last peer cannot leave
            # the renderer producing frames forever after disconnect.
            if client:
                tasks.append(asyncio.create_task(self.demand()))
            await asyncio.shield(asyncio.gather(*tasks, return_exceptions=True))
            with contextlib.suppress(RuntimeError, WebSocketDisconnect, OSError):
                await ws.close()
