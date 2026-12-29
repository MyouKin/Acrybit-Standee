"""Authenticated motion library. Only numeric performance channels enter the archive."""

from __future__ import annotations

import math
import secrets
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import Field, ValidationError, model_validator
from starlette.concurrency import run_in_threadpool

from backend.config import Schema
from backend.storage.store import Store

MAX_CLIP_BYTES = 24 * 1024**2
Name = Annotated[str, Field(min_length=1, max_length=100, pattern=r"^[\w./: -]+$")]
Scalar = Annotated[float, Field(strict=True, ge=-100000, le=100000)]
Weight = Annotated[float, Field(strict=True, ge=0, le=1)]
Axis = Annotated[float, Field(strict=True, ge=-1.001, le=1.001)]
Distance = Annotated[float, Field(strict=True, ge=-5, le=5)]


POSE = frozenset(
    [
        "head.yaw",
        "head.pitch",
        "head.roll",
        "body.yaw",
        "body.pitch",
        "body.roll",
        "gaze.x",
        "gaze.y",
        "eyes.left_open",
        "eyes.right_open",
        "eyes.smile",
        "eyes.left_smile",
        "eyes.right_smile",
        "mouth.open",
        "mouth.form",
        "brows.left",
        "brows.right",
        "brows.angle",
        "brows.left_angle",
        "brows.right_angle",
        "breath",
        "cheek",
    ]
)
RESERVED = {"__proto__", "constructor", "prototype"}


class Keyframe(Schema):
    t: int = Field(strict=True, ge=0, le=120000)
    pose: dict[Name, Axis] = Field(default_factory=dict, max_length=32)
    bones: dict[Name, tuple[Axis, Axis, Axis, Axis]] = Field(default_factory=dict, max_length=70)
    hips: tuple[Distance, Distance, Distance] | None = None
    expressions: dict[Name, Weight] = Field(default_factory=dict, max_length=160)
    parameters: dict[Name, Scalar] = Field(default_factory=dict, max_length=512)
    peace: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def valid(self):
        if not (self.bones or self.pose or self.parameters or self.expressions):
            raise ValueError("动作帧缺少通道")
        if not POSE.issuperset(self.pose) or any(
            not RESERVED.isdisjoint(group) for group in (self.bones, self.expressions, self.parameters)
        ):
            raise ValueError("不支持的通道名称")
        if any(abs(math.hypot(*q) - 1) > 0.028 for q in self.bones.values()):
            raise ValueError("动作四元数无效")
        return self


class Performance(Schema):
    format: Literal["acrybit.motion/1"]
    name: str = Field(min_length=1, max_length=64)
    source: Literal["live2d", "vrm", "procedural", "portrait", "bvh", "vrma", "preset"]
    frames: list[Keyframe] = Field(min_length=2, max_length=3602)

    @model_validator(mode="after")
    def ordered(self):
        if not self.name.strip():
            raise ValueError("请填写动作名称")
        if self.frames[0].t or any(a.t >= b.t for a, b in zip(self.frames, self.frames[1:])):
            raise ValueError("动作时间须从零递增")
        return self


def register_performances(app: FastAPI, store: Store):
    @app.get("/api/performances")
    def index():
        return store.performances()

    @app.get("/api/performances/{uid}")
    def read(uid: str):
        data = store.performance(uid)
        if data is None:
            raise HTTPException(404, "未找到动作")
        return Response(data, media_type="application/json")

    @app.delete("/api/performances/{uid}")
    def delete(uid: str):
        if not store.delete_performance(uid):
            raise HTTPException(404, "未找到动作")
        return {"ok": True}

    def save(data):
        try:
            clip = Performance.model_validate_json(data)
        except ValidationError as exc:
            raise HTTPException(422, "动作数据无效，请检查格式、时长和通道") from exc
        payload = clip.model_dump_json(exclude_defaults=True, exclude_none=True)
        if len(payload.encode()) > MAX_CLIP_BYTES:
            raise HTTPException(413, "动作过大，请缩短录制时间")
        uid = secrets.token_hex(12)
        duration = clip.frames[-1].t
        store.save_performance(uid, clip.name, duration, payload)
        return {"id": uid, "name": clip.name, "duration": duration}

    @app.post("/api/performances")
    async def create(request: Request):
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_CLIP_BYTES:
                raise HTTPException(413, "动作不能超过 24 MiB")
            body.extend(chunk)
        return await run_in_threadpool(save, body)
