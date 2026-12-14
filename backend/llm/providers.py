from __future__ import annotations

import asyncio
import json
import time
from collections.abc import AsyncIterator
from typing import Literal, Protocol

import httpx
from pydantic import Field, field_validator

from backend.config import Provider, Schema
from backend.llm.local import LocalEngine


class ModelQuery(Schema):
    provider: Literal["openai", "ollama", "llama"]
    base_url: str = Field(max_length=1024)
    llm_key: str | None = Field(default=None, max_length=2048, repr=False)

    @field_validator("base_url")
    @classmethod
    def endpoint(cls, url: str) -> str:
        return Provider.endpoint(url)


def service_url(base: str, provider: str, operation: Literal["chat", "list"]) -> str:
    if provider == "ollama":
        return base.removesuffix("/api") + ("/api/chat" if operation == "chat" else "/api/tags")
    if provider == "llama" and not base.endswith("/v1"):
        base += "/v1"
    return base + ("/chat/completions" if operation == "chat" else "/models")


async def list_models(query: ModelQuery, token: str) -> list[str]:
    """Read only model IDs at the explicitly chosen endpoint. Never run inference or follow redirects."""
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    if token:
        headers["Authorization"] = "Bearer " + token
    url = service_url(query.base_url, query.provider, "list")
    try:
        async with (
            asyncio.timeout(10),
            httpx.AsyncClient(
                timeout=httpx.Timeout(8, connect=4), trust_env=False, follow_redirects=False
            ) as client,
            client.stream("GET", url, headers=headers) as response,
        ):
            response.raise_for_status()
            body = bytearray()
            async for chunk in response.aiter_raw(chunk_size=65536):
                if len(body) + len(chunk) > 2 * 1024**2:
                    raise ValueError
                body.extend(chunk)
            data = json.loads(body)
        tag = query.provider == "ollama"
        rows = data["models" if tag else "data"]
        if not isinstance(rows, list):
            raise TypeError
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in {401, 403}:
            raise ValueError("服务未授权，请检查此地址的密钥") from None
        raise ValueError("该服务未提供模型列表，可直接填写模型 ID") from None
    except (httpx.HTTPError, OSError, TimeoutError):
        raise ValueError("无法连接模型服务，请检查地址和服务状态") from None
    except (ValueError, TypeError, KeyError, RecursionError):
        raise ValueError("模型列表格式无法识别，可直接填写模型 ID") from None
    names = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        name = (row.get("name") or row.get("model")) if tag else row.get("id")
        if (
            isinstance(name, str)
            and name.isprintable()
            and 0 < len(name.strip()) <= 280
            and not (token and token in name)
        ):
            names[name.strip()] = None
            if len(names) >= 512:
                break
    if not names:
        raise ValueError("服务没有返回可选模型，请检查已安装的模型或手动填写")
    return list(names)


class LLMProvider(Protocol):
    def stream(self, messages: list[dict], *, structured: bool = False) -> AsyncIterator[str]: ...


class HTTPProvider:
    def __init__(self, settings: Provider, secret: str, local: LocalEngine):
        self.cfg, self.secret, self.local = settings, secret, local

    async def endpoint(self):
        if self.cfg.provider == "local":
            base, token = await self.local.ensure(
                self.cfg.model, self.cfg.context, cpu_only=self.cfg.cpu_only
            )
            return base, token, "acrybit"
        return self.cfg.base_url, self.secret, self.cfg.model

    async def stream(self, messages: list[dict], *, structured=False):
        cfg = self.cfg
        base, token, model = await self.endpoint()
        ollama = cfg.provider == "ollama"
        data = {"model": model, "stream": True, "messages": messages}
        url = service_url(base, cfg.provider, "chat")
        if ollama:
            data["options"] = {
                "temperature": cfg.temperature,
                "num_predict": cfg.max_tokens,
                "num_ctx": cfg.context,
            }
            if structured:
                data["format"] = "json"
        else:
            data.update(temperature=cfg.temperature, max_tokens=cfg.max_tokens)
            if structured and cfg.provider in ("llama", "local"):
                data["response_format"] = {"type": "json_object"}
        headers = {"Authorization": "Bearer " + token} if token else {}
        async with (
            httpx.AsyncClient(trust_env=False, timeout=httpx.Timeout(70, connect=6)) as client,
            client.stream("POST", url, json=data, headers=headers) as response,
        ):
            response.raise_for_status()
            async for raw in response.aiter_lines():
                if cfg.provider == "local":
                    self.local.last_request = time.monotonic()
                line = raw.strip()
                if not line or line.startswith((":", "event:", "id:")):
                    continue
                payload = line.removeprefix("data:").strip()
                if payload == "[DONE]":
                    break
                part = json.loads(payload)
                if "error" in part:
                    raise ValueError("模型服务返回错误")
                if ollama:
                    content = part.get("message", {}).get("content")
                else:
                    choice = (part.get("choices") or [{}])[0]
                    content = (choice.get("delta") or choice.get("message") or {}).get("content")
                if isinstance(content, str) and content:
                    yield content
