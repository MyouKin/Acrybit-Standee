from __future__ import annotations

import asyncio
import importlib.util
import json
import secrets
import sys
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path

import cv2
from fastapi import FastAPI, HTTPException, Request, UploadFile, WebSocket
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import UnidentifiedImageError

from backend.behavior.motion import Adjustment, Submission, Workshop, motion3, retime, validate
from backend.behavior.performance import MAX_CLIP_BYTES, register_performances
from backend.components import Components, Install
from backend.config import HOME, LOCAL, ROOT, Profile, SettingsUpdate
from backend.llm.dialogue import Chat, Dialogue
from backend.llm.local import LocalEngine, models
from backend.llm.providers import ModelQuery, list_models
from backend.perception.calibration import calibrate
from backend.persona.creator import PSD_LIMIT, Creator
from backend.persona.packs import MAX_BYTES, Library, safe_path
from backend.protocol.frames import Display
from backend.protocol.gateway import DeviceGateway
from backend.protocol.vmc import register_vmc
from backend.resources import available
from backend.speech.engine import ASR, ZH, Utterance, speech, transcribe
from backend.storage.store import Store

VISION = {
    key: item["file"]
    for key, item in json.loads((ROOT / "configs/vision.json").read_text(encoding="utf-8")).items()
}


def vision_file(filename: str) -> Path | None:
    """Prefer the release's verified tracker; source installs download the same files on demand."""
    if filename not in VISION.values() or Path(filename).name != filename:
        return None
    for directory in (ROOT / "vision", LOCAL / "downloads"):
        path = directory / filename
        if path.is_file() and path.resolve() == path:
            return path
    return None


async def uploads(files: list[UploadFile], limit: int):
    entries = []
    if not 1 <= len(files) <= 1024:
        raise HTTPException(400, "文件数量不正确")
    for file in files:
        data = await file.read(limit + 1)
        limit -= len(data)
        if limit < 0:
            raise HTTPException(413, "文件过大")
        entries.append((file.filename or "image.png", data))
    return entries


def same_origin(headers) -> bool:
    host = headers.get("host", "")
    origin = headers.get("origin")
    hostname, sep, port = host.partition(":")
    return (
        hostname in ("127.0.0.1", "localhost", "testserver")
        and (not sep or port.isdigit())
        and (not origin or origin == "http://" + host)
    )


def create_app(root: Path = HOME, token: str | None = None):
    cv2.setNumThreads(2)
    token = token or secrets.token_urlsafe(32)
    store = Store(root)
    library = Library(root)
    local = LocalEngine()
    dialogue = Dialogue(store, local)
    creator = Creator(root, library, local, store)
    gateway = DeviceGateway()
    try:
        gateway.hub.configure(Display.model_validate(store.get("display", {})))
    except ValueError:
        pass  # A stale display preference must not prevent the stand from opening.
    sdk = LOCAL / "sdk"
    components = Components(library)
    job_lock = asyncio.Lock()
    import_lock = asyncio.Lock()

    def model_ready():
        return (
            (sdk / "Core/live2dcubismcore.min.js").is_file()
            and (sdk / "runtime.js").is_file()
            and (sdk / "Framework/Shaders/WebGL").is_dir()
        )

    if store.preferences().selected not in library.items:
        store.put("prefs", {**store.preferences().model_dump(), "selected": "acry"})

    @asynccontextmanager
    async def lifespan(_):
        try:
            yield
        finally:
            await gateway.switch(False)
            await components.cancel()
            await creator.cancel()
            await local.close()
            store.close()

    app = FastAPI(lifespan=lifespan, openapi_url=None, docs_url=None, redoc_url=None)
    app.state.store = store
    app.state.gateway = gateway
    app.state.local = local

    def authenticated(conn):
        secret = conn.cookies.get("acrybit_session", "")
        return secrets.compare_digest(secret.encode(), token.encode())

    register_vmc(app, authenticated, same_origin)
    register_performances(app, store)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if not same_origin(request.headers):
            return Response(status_code=403)
        path = request.url.path
        if path.startswith("/api/") and not authenticated(request):
            return Response(status_code=401)
        if path.startswith("/api/shaders") and not model_ready():
            return Response(status_code=404)
        try:
            size = int(request.headers.get("content-length") or 0)
        except ValueError:
            return Response(status_code=400)
        limit = {
            "/api/import": MAX_BYTES + 1024**2,
            "/api/performances": MAX_CLIP_BYTES,
            "/api/calibrate": 65 * 1024**2,
            "/api/transcribe": 4 * 1024**2,
        }.get(path, 2 * 1024**2)
        if path.startswith("/api/creator/") and path.endswith("/layers"):
            limit = PSD_LIMIT + 1024**2
        if not 0 <= size <= limit:
            return Response(status_code=413)
        reply = await call_next(request)
        reply.headers["X-Content-Type-Options"] = "nosniff"
        reply.headers["Referrer-Policy"] = "no-referrer"
        reply.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
            "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; "
            "connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        )
        if path.startswith("/api/") or path == "/":
            reply.headers["Cache-Control"] = "no-store"
        return reply

    @app.exception_handler(RequestValidationError)
    async def invalid(_, err):
        # Never echo request bodies, which could contain an API key or private prompt.
        field = ".".join(str(k) for k in err.errors()[0]["loc"] if k != "body")
        return JSONResponse({"detail": f"请检查输入字段 {field}"}, status_code=422)

    @app.exception_handler(ValueError)
    async def bad_data(_, err):
        msg = str(err).split("\n")[0][:160]
        return JSONResponse({"detail": msg}, status_code=422)

    @app.get("/health")
    async def health():
        return {"ready": True}

    @app.post("/session")
    async def sign_in(request: Request):
        if not secrets.compare_digest(request.headers.get("x-session", "").encode(), token.encode()):
            raise HTTPException(403)
        reply = Response(status_code=204)
        reply.set_cookie("acrybit_session", token, httponly=True, samesite="strict", path="/api")
        return reply

    def pack(slug):
        if slug not in library.items:
            raise HTTPException(404, "角色不存在")
        return library.items[slug]

    def profile(slug):
        return store.profile(slug, pack(slug).initial)

    @app.get("/api/state")
    def state():
        voice = bool(importlib.util.find_spec("sherpa_onnx"))
        whisper = bool(importlib.util.find_spec("faster_whisper"))
        return {
            "settings": store.public_settings(),
            "characters": [c.describe(store) for c in list(library.items.values())],
            "errors": library.errors,
            "sdk": model_ready(),
            "production_tools": (ROOT / "scripts/setup.sh").is_file() and sys.platform == "linux",
            "creator": creator.installed(),
            "binder": creator.binder_installed(),
            "local_models": [{"id": i, "name": p.stem} for i, p in models().items()],
            "visuals": store.get("visuals", {}),
            "speech": {
                "sensevoice": voice
                and all((ASR.parent / "sensevoice" / f).is_file() for f in ["tokens.txt", "model.int8.onnx"]),
                "zh": voice and all((ZH / f).is_file() for f in ["model.onnx", "lexicon.txt", "tokens.txt"]),
                "ja": bool(importlib.util.find_spec("pyopenjtalk")),
                "small": whisper
                and all(
                    (ASR.parent / "whisper-small" / f).is_file()
                    for f in ["model.bin", "tokenizer.json", "config.json"]
                ),
                "asr": whisper
                and all((ASR / f).is_file() for f in ["model.bin", "tokenizer.json", "config.json"]),
            },
            "tracker": vision_file(VISION["face"]) is not None,
            "body_tracker": vision_file(VISION["body"]) is not None,
            "hand_tracker": vision_file(VISION["hands"]) is not None,
        }

    @app.get("/api/components")
    def components_info():
        return components.info()

    @app.post("/api/components")
    async def install(body: Install):
        async with job_lock:
            if creator.owner:
                raise HTTPException(409, "正在制作角色，请稍后安装")
            return await components.start(body)

    @app.delete("/api/components")
    async def cancel_install():
        return await components.cancel()

    @app.get("/api/compute")
    async def compute():
        info = await asyncio.to_thread(available)
        return {
            "ram": info.ram,
            "vram": info.vram,
            "utilization": info.gpu_busy,
            "loaded": local.running,
            "gpu_offload": local.offload if local.running else None,
            "creating": bool(creator.owner),
        }

    @app.delete("/api/compute")
    async def unload():
        await local.close()
        return await compute()

    @app.put("/api/visuals")
    def save_visuals(body: dict):
        if len(json.dumps(body, allow_nan=False)) > 16384:
            raise ValueError("显示设置过大")
        # Devices and local media must be requested again by the user.
        if body.get("mode") not in ("sky", "dusk", "clear", "color", "grid", "checker"):
            body["mode"] = "sky"
        store.put("visuals", body)
        return {"ok": True}

    @app.get("/api/models")
    async def local_catalog():
        found = await asyncio.to_thread(models)
        return [{"id": key, "name": path.stem} for key, path in found.items()]

    @app.post("/api/models")
    async def remote_catalog(body: ModelQuery):
        saved = store.secret("llm", body)
        token = saved if body.llm_key is None else body.llm_key.strip()
        return {"models": await list_models(body, token), "key_set": bool(saved)}

    @app.put("/api/settings")
    async def settings(cfg: SettingsUpdate):
        pack(cfg.selected)
        before = store.preferences().llm
        result = store.configure(cfg)
        if (
            cfg.llm.provider != "local"
            or before.model != cfg.llm.model
            or before.context != cfg.llm.context
            or before.cpu_only != cfg.llm.cpu_only
        ):
            await local.close()
        return result

    @app.get("/api/characters/{slug}")
    def details(slug: str):
        return {
            "profile": profile(slug),
            "history": store.history(slug),
            "motions": store.motions(slug),
            "project": creator.project(slug),
        }

    @app.put("/api/characters/{slug}")
    def update(slug: str, body: Profile):
        pack(slug)
        store.save_profile(slug, body)
        return body

    @app.delete("/api/characters/{slug}/history")
    def clear(slug: str):
        store.clear_history(slug)
        return {"ok": True}

    @app.get("/api/characters/{slug}/asset/{name:path}")
    def assets(slug: str, name: str):
        path = safe_path(pack(slug).root, name)
        if not path.is_file() or path.suffix == ".md":
            raise HTTPException(404)
        return FileResponse(path, media_type="model/gltf-binary" if path.suffix.lower() == ".vrm" else None)

    @app.get("/api/creator/{slug}")
    def creator_progress(slug: str):
        return creator.status(slug)

    @app.post("/api/creator/{slug}")
    async def creator_run(slug: str, plan_only: bool = True, vision: bool = False):
        async with job_lock:
            if components.job:
                raise HTTPException(409, "正在安装组件，请稍后制作")
            return await creator.start(slug, plan_only, vision)

    @app.delete("/api/creator/{slug}")
    async def creator_stop(slug: str):
        await creator.cancel(slug)
        return creator.status(slug)

    @app.put("/api/creator/{slug}/layers")
    async def use_layers(slug: str, file: UploadFile):
        return await creator.layers(slug, file)

    @app.delete("/api/creator/{slug}/layers")
    async def clear_layers(slug: str):
        return await creator.layers(slug, None)

    @app.get("/api/creator/{slug}/archive")
    def creator_package(slug: str):
        folder = creator.folder(slug)
        target = creator.status(slug).get("id")
        if not target or target not in library.items:
            raise HTTPException(404)
        path = folder / ("Acrybit-" + target + ".zip")
        if not path.is_file():
            raise HTTPException(404)
        return FileResponse(path, filename=path.name, media_type="application/zip")

    @app.get("/api/creator/{slug}/poses")
    def creator_preview(slug: str):
        path = creator.folder(slug) / "package/review/poses.png"
        if not path.is_file():
            raise HTTPException(404)
        return FileResponse(path)

    @app.get("/api/creator/{slug}/review")
    def creator_review(slug: str):
        return creator.review(slug)

    @app.get("/api/creator/{slug}/poses/{pose}")
    def creator_frame(slug: str, pose: str):
        if not any(item["id"] == pose for item in creator.review(slug)["poses"]):
            raise HTTPException(404)
        return FileResponse(creator.folder(slug) / "package/review" / f"{pose}.png", media_type="image/png")

    @app.post("/api/import")
    async def upload(files: list[UploadFile]):
        try:
            async with import_lock:
                entries = await uploads(files, MAX_BYTES)
                existing = await asyncio.to_thread(library.existing, entries)
                if existing:
                    return {**existing.describe(store), "reused": True}
                p = await asyncio.to_thread(library.import_assets, entries)
        except (
            zipfile.BadZipFile,
            KeyError,
            AttributeError,
            OSError,
            UnidentifiedImageError,
            TypeError,
            RuntimeError,
        ) as ex:
            raise HTTPException(422, "角色包不完整，检查配置、模型文件和纹理") from ex
        return p.describe(store)

    @app.post("/api/characters/{slug}/chat")
    async def chat(slug: str, body: Chat):
        persona = profile(slug)

        async def stream():
            async for event in dialogue.chat(slug, persona, body):
                yield json.dumps(event, ensure_ascii=False) + "\n"

        return StreamingResponse(stream(), media_type="application/x-ndjson")

    @app.post("/api/motion")
    async def generate(body: Workshop):
        return await dialogue.generate(body)

    @app.post("/api/motion/adjust")
    def adjust(body: Adjustment):
        return retime(body.motion, body.catalog, body.strength, body.tempo)

    @app.post("/api/motion/export")
    def export(body: Submission):
        return motion3(body.motion, body.catalog)

    @app.post("/api/characters/{slug}/motions")
    def save(slug: str, body: Submission):
        pack(slug)  # Persist only a validated, restorable clip.
        motion = validate(body.motion, body.catalog)
        return {"id": store.save_motion(slug, motion), "motion": motion}

    @app.delete("/api/characters/{slug}/motions/{uid}")
    def forget(slug: str, uid: str):
        store.delete_motion(slug, uid)
        return {"ok": True}

    @app.post("/api/characters/{slug}/speech")
    async def speak(slug: str, body: Utterance):
        cfg = store.preferences().speech
        voice = profile(slug).voice
        try:
            buf = await speech(cfg, body, voice, store.secret("speech", cfg))
            return Response(content=buf, media_type="audio/wav")
        except Exception as ex:
            raise HTTPException(503, "语音暂不可用，文字对话不受影响。检查语音包或服务设置。") from ex

    @app.post("/api/transcribe")
    async def listen(request: Request):
        if int(request.headers.get("content-length") or 0) > 4 * 1024**2:
            raise HTTPException(413)
        try:
            text = await asyncio.to_thread(
                transcribe,
                await request.body(),
                store.preferences().speech.language,
                store.preferences().speech.asr,
            )
        except Exception as ex:
            raise HTTPException(422, "未能识别，请检查录音与本地识别包") from ex
        return {"text": text}

    @app.post("/api/calibrate")
    async def calibrate_board(
        files: list[UploadFile], columns: int = 9, rows: int = 6, square_mm: float = 24
    ):
        images = await uploads(files, 64 * 1024**2)
        try:
            return await asyncio.to_thread(calibrate, [v for _, v in images], columns, rows, square_mm)
        except cv2.error as ex:
            raise HTTPException(422, "无法标定，请调整棋盘格拍摄角度") from ex

    @app.get("/api/display")
    async def screen():
        return gateway.status()

    @app.put("/api/display")
    async def set_display(body: Display):
        # Only owner changes persist. A device's first hello is for this session only.
        store.put("display", body.model_dump())
        gateway.hub.configure(body)
        await gateway.hub.demand()
        return gateway.status()

    @app.put("/api/lan")
    async def lan(enabled: bool):
        return await gateway.switch(enabled)

    @app.post("/api/display/rotate")
    async def rotate_code():
        await gateway.hub.reset()
        return gateway.status()

    @app.websocket("/api/host")
    async def host(ws: WebSocket):
        if not same_origin(ws.headers) or not authenticated(ws):
            return await ws.close(4403)
        await gateway.hub.receive_host(ws)

    @app.get("/api/sdk/{filename}")
    def runtime(filename: str):
        if filename in VISION.values():
            path = vision_file(filename)
            if path is None:
                raise HTTPException(404, "请先安装追踪组件")
            return FileResponse(path, media_type="application/octet-stream")
        if not model_ready() or filename not in {"core.js", "runtime.js"}:
            raise HTTPException(404)
        return FileResponse(
            sdk / ("Core/live2dcubismcore.min.js" if filename == "core.js" else filename),
            media_type="text/javascript",
        )

    app.mount("/api/shaders", StaticFiles(directory=sdk / "Framework/Shaders/WebGL", check_dir=False))
    app.mount("/terminal", gateway.app)
    dist = ROOT / "frontend/dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True))
    return app
