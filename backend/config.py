from __future__ import annotations

import os
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"
HOME = Path(os.getenv("ACRYBIT_HOME", LOCAL / "user")).expanduser().resolve()
ID = r"^[a-z0-9][a-z0-9_-]{0,62}$"


class Schema(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Provider(Schema):
    provider: Literal["mock", "openai", "ollama", "llama", "local"] = "mock"
    base_url: str = Field(default="http://127.0.0.1:1234/v1", max_length=1024)
    model: str = Field(default="", max_length=280)
    temperature: float = Field(default=0.68, ge=0, le=2)
    context: int = Field(default=8192, ge=1024, le=131072)
    max_tokens: int = Field(default=512, ge=64, le=8192)
    vision: bool = False
    autonomous: bool = True
    cpu_only: bool = False

    @field_validator("base_url")
    @classmethod
    def endpoint(cls, url: str) -> str:
        u = urlsplit(url.strip())
        if (
            u.scheme not in {"http", "https"}
            or not u.hostname
            or u.username
            or u.password
            or u.query
            or u.fragment
            or any(c.isspace() for c in url)
        ):
            raise ValueError("请使用不含密钥的 HTTP(S) 服务地址")
        _ = u.port
        return url.strip().rstrip("/")


class Speech(Schema):
    provider: Literal["mock", "local", "openai"] = "local"
    language: Literal["auto", "zh", "ja"] = "auto"
    asr: Literal["tiny", "small", "sensevoice"] = "tiny"
    speed: float = Field(default=1.0, ge=0.65, le=1.55)
    volume: float = Field(default=0.72, ge=0, le=1)
    enabled: bool = False
    base_url: str = Field(default="https://api.openai.com/v1", max_length=1024)
    model: str = Field(default="tts-1", max_length=120)
    voice: str = Field(default="alloy", max_length=100)

    @field_validator("base_url")
    @classmethod
    def endpoint(cls, url: str) -> str:
        return Provider.endpoint(url)


class Preferences(Schema):
    selected: str = Field(default="mao-demo", pattern=ID)
    llm: Provider = Field(default_factory=Provider)
    speech: Speech = Field(default_factory=Speech)


class SettingsUpdate(Preferences):
    llm_key: str | None = Field(None, max_length=2048)
    speech_key: str | None = Field(None, max_length=2048)


class Behavior(Schema):
    default_emotion: str = Field("neutral", max_length=40)
    amplitude: float = Field(0.72, ge=0, le=1.5)
    blink_seconds: float = Field(4.2, ge=1, le=18)
    breath: float = Field(0.55, ge=0, le=1)
    expression: float = Field(0.85, ge=0, le=1)
    activity: float = Field(0.78, ge=0, le=1.5)
    idle: bool = True
    proactive_minutes: int = Field(0, ge=0, le=240)
    absent: Literal["rest", "sleep", "idle"] = "rest"
    tempo: float = Field(1, ge=0.4, le=2)
    styles: dict[
        Annotated[str, Field(min_length=1, max_length=40)], Annotated[float, Field(ge=0, le=1.6)]
    ] = Field(max_length=32, default_factory=lambda: {"happy": 1.1, "shy": 0.65, "sleepy": 0.45, "sad": 0.5})


class Voice(Schema):
    speed: float = Field(1, ge=0.7, le=1.5)
    voice: str = Field("", max_length=100)


class Profile(Schema):
    name: str = Field(min_length=1, max_length=48)
    persona: str = Field(min_length=1, max_length=16000)
    memory: str = Field("", max_length=6000)
    behavior: Behavior = Field(default_factory=Behavior)
    voice: Voice = Field(default_factory=Voice)
    parameter_map: dict[
        Annotated[str, Field(min_length=1, max_length=70)],
        Annotated[str, Field(min_length=1, max_length=128)],
    ] = Field(default_factory=dict, max_length=256)

    @field_validator("name", "persona")
    @classmethod
    def nonempty(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("名字与人设不能为空")
        return value.strip()
