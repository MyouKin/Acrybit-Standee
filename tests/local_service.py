"""Optional integration check with an existing model. Starts one short-lived private llama-server."""

import argparse
import asyncio
import time

from backend.config import Provider
from backend.llm.local import LocalEngine, models
from backend.llm.providers import HTTPProvider, ModelQuery, list_models
from backend.resources import available


async def check(mode: str, model: str):
    candidates = models()
    if not model and len(candidates) == 1:
        model = next(iter(candidates))
    if model not in candidates:
        raise SystemExit("请用 --model 指定本机模型 ID，可选 ID " + ", ".join(candidates))

    async def respond(config, secret=""):
        chunks = []
        async with asyncio.timeout(100):
            async for part in HTTPProvider(config, secret, service).stream(
                [{"role": "user", "content": "用一句简短的中文问好，提到今天的天气。只回答这句话。"}]
            ):
                chunks.append(part)
        assert len(chunks) >= 2 and "".join(chunks).strip()
        print(config.provider, "text chunks", len(chunks), "characters", len("".join(chunks)), available())

    service = LocalEngine()
    cpu = mode == "cpu"
    print("Starting", mode, available(), flush=True)
    try:
        base, token = await service.ensure(model, 4096, cpu_only=cpu)
        assert base.startswith("http://127.0.0.1:")
        assert not cpu or not service.offload
        print("GPU offloading permitted:", service.offload, flush=True)
        await respond(Provider(provider="local", model=model, context=4096, max_tokens=80, cpu_only=cpu))
        for kind in ("llama", "openai"):
            url = base.removesuffix("/v1") if kind == "llama" else base
            entries = await list_models(ModelQuery(provider=kind, base_url=url), token)
            assert len(entries) == 1
            await respond(Provider(provider=kind, base_url=url, model=entries[0], max_tokens=80), token)
        service.idle_timeout = 1.0
        service.last_request = time.monotonic()
        async with asyncio.timeout(12):
            while service.running:
                await asyncio.sleep(0.2)
        print("LOCAL COMPATIBILITY AND IDLE RELEASE PASS")
    finally:
        await service.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["auto", "cpu"], default="auto")
    parser.add_argument("--model", default="")
    args = parser.parse_args()
    asyncio.run(check(args.mode, args.model))
