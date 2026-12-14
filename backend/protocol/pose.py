"""A compact pose used by hardware. Angles are normalised to the current model's travel."""

from typing import Annotated, Literal

from pydantic import Field

from backend.config import Schema

Axis = Annotated[float, Field(ge=-1, le=1)]
Unit = Annotated[float, Field(ge=0, le=1)]
Label = Annotated[str, Field(min_length=1, max_length=180)]


class Rotation(Schema):
    yaw: Axis
    pitch: Axis
    roll: Axis


class Gaze(Schema):
    x: Axis
    y: Axis


class Eyes(Schema):
    left_open: Unit
    right_open: Unit
    smile: Unit


class Brows(Schema):
    left: Axis
    right: Axis
    angle: Axis


class Mouth(Schema):
    open: Unit
    form: Axis
    viseme: str | None = Field(None, max_length=32)


class AvatarPose(Schema):
    head: Rotation
    body: Rotation
    gaze: Gaze
    eyes: Eyes
    brows: Brows
    mouth: Mouth
    breath: Unit
    cheek: Unit = 0


class PoseEvent(Schema):
    type: Literal["pose"]
    timestamp: int = Field(ge=0, le=2**53 - 1)
    state: Literal["idle", "listening", "thinking", "speaking", "reacting", "sleeping", "user_absent"]
    pose: AvatarPose
    gestures: list[Label] = Field(default_factory=list, max_length=5)
    expressions: list[Label] = Field(default_factory=list, max_length=3)
