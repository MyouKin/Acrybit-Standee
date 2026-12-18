"""Runtime limits are expressed relative to each Cubism parameter's actual span."""

from __future__ import annotations

import itertools
import re
from typing import Annotated, Literal

from pydantic import Field, model_validator

from backend.config import Schema

Gesture = Literal[
    "nod",
    "shake",
    "head_tilt",
    "smile",
    "surprise",
    "shy",
    "think",
    "sleepy",
    "sigh",
    "happy_eyes",
    "wink",
    "look_left",
    "look_right",
    "impatient",
    "blink",
    "look_up",
    "look_down",
]
Emotion = Literal["neutral", "happy", "shy", "sad", "surprised", "sleepy", "curious", "annoyed"]
PROTECTED = re.compile(
    r"opacity|visible|toggle|switch|costume|outfit|part[s_]|cloth|hide|display|mask|button|透明度|切替|非表示|换装",
    re.IGNORECASE,
)
SEMANTICS = {
    "head.yaw",
    "head.pitch",
    "head.roll",
    "body.yaw",
    "body.pitch",
    "body.roll",
    "eyes.left_open",
    "eyes.right_open",
    "eyes.smile",
    "eyes.left_smile",
    "eyes.right_smile",
    "gaze.x",
    "gaze.y",
    "brows.left",
    "brows.right",
    "brows.angle",
    "brows.left_angle",
    "brows.right_angle",
    "mouth.open",
    "mouth.form",
    "breath",
    "cheek",
}


class Parameter(Schema):
    id: str = Field(min_length=1, max_length=128)
    min: float
    max: float
    default: float
    current: float
    semantic: str = Field("", max_length=70)
    writable: bool = True

    @model_validator(mode="after")
    def bounds(self):
        if not (self.min <= self.default <= self.max and self.min <= self.current <= self.max):
            raise ValueError(f"{self.id} 超出参数范围")
        if self.min == self.max or PROTECTED.search(self.id) or max(abs(self.min), abs(self.max)) > 100000:
            self.writable = False
        if self.semantic and self.semantic not in SEMANTICS:
            self.semantic = ""
        return self


class Frame(Schema):
    t_ms: int = Field(ge=0, le=8000, strict=True)
    value: float = Field(strict=True)


class Curve(Schema):
    parameter: str = Field(min_length=1, max_length=128)
    mode: Literal["additive", "absolute"] = "additive"
    keyframes: list[Frame] = Field(min_length=3, max_length=24)


class Motion(Schema):
    name: str = Field(min_length=1, max_length=64, pattern=r"^[^\x00-\x1f/\\]+$")
    duration_ms: int = Field(ge=350, le=8000, strict=True)
    curves: list[Curve] = Field(min_length=1, max_length=24)

    def dips_below_neutral(self, axis: Parameter) -> bool:
        """A validated clip already returns to neutral. Check the downward part of a nod."""
        for curve in self.curves:
            if curve.parameter == axis.id:
                neutral = 0 if curve.mode == "additive" else axis.default
                return any(key.value < neutral - 1e-5 for key in curve.keyframes[1:-1])
        return False


class Catalog(Schema):
    parameters: list[Parameter] = Field(max_length=1024)
    motions: list[Annotated[str, Field(max_length=180)]] = Field(default_factory=list, max_length=256)
    expressions: list[Annotated[str, Field(max_length=180)]] = Field(default_factory=list, max_length=256)

    @model_validator(mode="after")
    def unique(self):
        if len({p.id for p in self.parameters}) != len(self.parameters):
            raise ValueError("参数 ID 必须唯一")
        return self

    def supported(self):
        return {p.id: p for p in self.parameters if p.writable}

    def nod_axis(self) -> Parameter:
        # The offline nod also drives body pitch. Use it only when the head cannot bow.
        for semantic in ("head.pitch", "body.pitch"):
            for p in self.parameters:
                if p.writable and p.semantic == semantic and p.min < p.default:
                    return p
        raise ValueError("此模型没有可以向下点头的俯仰参数，请检查参数映射")


class Workshop(Schema):
    catalog: Catalog
    prompt: str = Field(min_length=1, max_length=500)
    strength: float = Field(default=1, ge=0.15, le=1.4)
    tempo: float = Field(default=1, ge=0.5, le=1.6)


class Submission(Schema):
    catalog: Catalog
    motion: Motion


class Adjustment(Submission):
    strength: float = Field(default=1, ge=0.15, le=1.4)
    tempo: float = Field(default=1, ge=0.5, le=1.6)


class Cue(Schema):
    gesture: Gesture
    intensity: float = Field(default=0.65, ge=0, le=1)
    duration_ms: int = Field(default=1250, ge=250, le=8000)


class Mood(Schema):
    name: Emotion = "neutral"
    intensity: float = Field(default=0.5, ge=0, le=1)


class VoiceStyle(Schema):
    speed: float = Field(default=1, ge=0.7, le=1.4)
    energy: float = Field(default=0.65, ge=0, le=1)


class Reaction(Schema):
    emotion: Mood = Field(default_factory=Mood)
    behavior: list[Cue] = Field(default_factory=list, max_length=5)
    speech_style: VoiceStyle = Field(default_factory=VoiceStyle)
    motion: Motion | None = None


def validate(motion: Motion, catalog: Catalog) -> Motion:
    params = catalog.supported()
    seen = set()
    count = 0
    for c in motion.curves:
        p = params.get(c.parameter)
        if p is None:
            raise ValueError(f"模型没有可驱动的 {c.parameter}")
        target = p.semantic or p.id
        aliases = {
            "eyes.smile": {"eyes.left_smile", "eyes.right_smile"},
            "brows.angle": {"brows.left_angle", "brows.right_angle"},
        }
        owners = aliases.get(target, {target})
        if seen.intersection(owners):
            raise ValueError("同一动作不能重复覆盖一个参数或语义")
        seen.update(owners)
        keys = c.keyframes
        count += len(keys)
        if count > 256:
            raise ValueError("关键帧总数超过 256")
        if keys[0].t_ms != 0 or keys[-1].t_ms != motion.duration_ms:
            raise ValueError("关键帧须覆盖完整时长")
        anchor = 0.0 if c.mode == "additive" else p.default
        if max(abs(keys[0].value - anchor), abs(keys[-1].value - anchor)) > 1e-5:
            raise ValueError("动作必须从中立姿态开始、结束")
        for i, k in enumerate(keys):
            absolute = p.default + k.value if c.mode == "additive" else k.value
            if not p.min - 1e-6 <= absolute <= p.max + 1e-6:
                raise ValueError(f"{p.id} 超出 {p.min:g} 至 {p.max:g}")
            if i:
                dt = k.t_ms - keys[i - 1].t_ms
                if dt < 40:
                    raise ValueError("关键帧必须严格递增，且间隔至少 40 毫秒")
                speed = abs(k.value - keys[i - 1].value) * 1000 / dt / (p.max - p.min)
                # Bound average velocity. Smoothstep peaks at 1.5 times this value.
                max_speed = 10.0 if p.semantic.endswith("_open") else 4.0
                if speed > max_speed:
                    raise ValueError(f"{p.id} 变化过快")
    return motion


def motion3(motion: Motion, catalog: Catalog) -> dict:
    validate(motion, catalog)
    params = catalog.supported()
    curves, segments, points = [], 0, 0
    for c in motion.curves:
        origin = params[c.parameter].default if c.mode == "additive" else 0
        values = [(f.t_ms / 1000, f.value + origin) for f in c.keyframes]
        data = list(values[0])
        for (start, a), (end, b) in itertools.pairwise(values):
            third = (end - start) / 3
            data.extend([1, start + third, a, end - third, b, end, b])
            segments += 1
        points += 1 + 3 * (len(values) - 1)
        curves.append({"Target": "Parameter", "Id": c.parameter, "Segments": data})
    return {
        "Version": 3,
        "Meta": {
            "Duration": motion.duration_ms / 1000,
            "Fps": 60,
            "Loop": False,
            "AreBeziersRestricted": True,
            "FadeInTime": 0.12,
            "FadeOutTime": 0.2,
            "CurveCount": len(curves),
            "TotalSegmentCount": segments,
            "TotalPointCount": points,
            "UserDataCount": 0,
            "TotalUserDataSize": 0,
        },
        "Curves": curves,
    }


def retime(motion: Motion, catalog: Catalog, strength: float, tempo: float) -> Motion:
    validate(motion, catalog)
    result = motion.model_copy(deep=True)
    result.duration_ms = max(350, min(8000, round(motion.duration_ms / tempo)))
    params = catalog.supported()
    for c in result.curves:
        p = params[c.parameter]
        shift = p.default if c.mode == "additive" else 0
        for k in c.keyframes:
            k.t_ms = round(k.t_ms * result.duration_ms / motion.duration_ms)
            k.value = min(p.max, max(p.min, p.default + (k.value + shift - p.default) * strength)) - shift
    return validate(result, catalog)
