"""Import only inert, bounded assets. The SDK owns all moc3 decoding."""

from __future__ import annotations

import hashlib
import io
import json
import re
import secrets
import shutil
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from PIL import Image

from backend.config import ID, LOCAL, ROOT, Profile
from backend.persona.vrm import validate_vrm

MAX_BYTES = 256 * 1024**2
IMAGE = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED = IMAGE | {".moc3", ".json", ".md", ".vrm"}
DEFAULT_PERSONA = (ROOT / "configs/portrait.md").read_text().strip()


def safe_path(root: Path, path: str) -> Path:
    p = PurePosixPath(path)
    if (
        not path
        or p.is_absolute()
        or ".." in p.parts
        or any(c in path for c in "\\:\x00?#%")
        or len(p.parts) > 20
        or len(path) > 512
    ):
        raise ValueError("文件路径不合法")
    dest = (root / p).resolve()
    if not dest.is_relative_to(root.resolve()) or dest.suffix.lower() not in ALLOWED:
        raise ValueError("不支持该文件类型或路径")
    return dest


def read_json(path: Path, missing=None):
    if not path.exists() and missing is not None:
        return missing
    if path.stat().st_size > 4 * 1024**2:
        raise ValueError("角色描述文件太大")
    doc = json.loads(path.read_text("utf-8-sig"))
    if not isinstance(doc, dict):
        raise ValueError("角色配置应为 JSON 对象")  # noqa: TRY004 - file format validation
    return doc


def check_image(path: Path):
    with Image.open(path) as image:
        if image.format not in {"PNG", "JPEG", "WEBP"} or image.width * image.height > 36_000_000:
            raise ValueError("请使用不超过 3600 万像素的 PNG、JPEG 或 WebP")
        image.verify()
        return image.width * image.height


def validate_model(path: Path):
    if not path.name.endswith(".model3.json"):
        raise ValueError("请选择 model3.json 入口")
    doc = read_json(path)
    refs = doc["FileReferences"]
    if not (
        refs.get("Moc", "").endswith(".moc3")
        and isinstance(refs.get("Textures"), list)
        and 1 <= len(refs["Textures"]) <= 16
    ):
        raise ValueError("模型缺少 moc3 或纹理")
    required = [refs["Moc"], *refs["Textures"]]
    required.extend(refs[k] for k in ("Physics", "Pose", "UserData") if refs.get(k))
    for group in [refs.get("Expressions", []), *refs.get("Motions", {}).values()]:
        required.extend(item["File"] for item in group)
    if len(required) > 512:
        raise ValueError("模型引用文件过多")
    texture_pixels = 0
    for name in required:
        asset = safe_path(path.parent, name)
        if not asset.is_file():
            raise ValueError(f"缺少模型资源 {name}")
        if asset.suffix.lower() in IMAGE:
            texture_pixels += check_image(asset)
            if texture_pixels > 64 * 1024**2:
                raise ValueError("解码后纹理超过 256 MiB，请先降低纹理尺寸")
        elif asset.suffix == ".json":
            read_json(asset)


@dataclass
class Pack:
    id: str
    root: Path
    kind: str
    model: str
    alt: str
    greeting: str
    credit: str
    initial: Profile
    upper_only: bool = False

    @classmethod
    def read(cls, root: Path):
        meta = read_json(root / "character.json")
        slug = meta["id"]
        kind = meta["kind"]
        upper_only = meta.get("upper_only", False)
        if not isinstance(upper_only, bool):
            raise ValueError("upper_only 必须为布尔值")  # noqa: TRY004 - file format validation
        if not re.fullmatch(ID, slug) or kind not in ("portrait", "live2d", "procedural", "vrm"):
            raise ValueError("不支持该角色包")
        model = meta.get("model", "")
        if kind != "procedural" and not safe_path(root, model).is_file():
            raise ValueError("模型或立绘文件不存在")
        if kind == "vrm" and Path(model).suffix.lower() != ".vrm":
            raise ValueError("VRM 角色缺少入口")
        text = root / "persona.md"
        profile = Profile(
            name=meta["name"],
            persona=text.read_text("utf-8-sig") if text.exists() else DEFAULT_PERSONA,
            behavior=read_json(root / "behavior.json", {}),
            voice=read_json(root / "voice.json", {}),
            parameter_map=read_json(root / "parameter_map.json", {}),
        )
        return cls(
            slug,
            root,
            kind,
            model,
            str(meta.get("alt", ""))[:90],
            str(meta.get("greeting", "我在。今天过得怎么样？"))[:160],
            str(meta.get("credit", ""))[:160],
            profile,
            upper_only,
        )

    def describe(self, store):
        profile = store.profile(self.id, self.initial)
        preview = (
            self.model
            if self.kind == "portrait"
            else next(
                (f"original{ext}" for ext in sorted(IMAGE) if (self.root / f"original{ext}").is_file()), ""
            )
        )
        return {
            "id": self.id,
            "name": profile.name,
            "preview": preview,
            "kind": self.kind,
            "upper_only": self.upper_only,
            "model": self.model,
            "alt": self.alt,
            "greeting": self.greeting,
            "credit": self.credit,
        }


class Library:
    def __init__(self, root: Path):
        self.root = root / "characters"
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.items: dict[str, Pack] = {}
        self.errors: list[str] = []
        for parent in (ROOT / "characters", LOCAL / "demos", self.root):
            for entry in sorted(parent.glob("*/character.json")):
                if entry.parent.name.startswith("."):
                    continue
                try:
                    p = Pack.read(entry.parent)
                    if (
                        parent == ROOT / "characters"
                        and p.kind != "procedural"
                        and not (p.root / p.model).exists()
                    ):
                        continue
                    if p.id not in self.items:
                        self.items[p.id] = p
                except (ValueError, TypeError, AttributeError, KeyError, OSError):
                    if parent != ROOT / "characters" or entry.parent.name not in {"mao-demo", "hiyori-demo"}:
                        self.errors.append(entry.parent.name)

    def existing(self, entries: list[tuple[str, bytes]]) -> Pack | None:
        # A second drop of the exact same source should recover the previous work.
        # A ZIP or directory is always a separate persona, even with identical artwork.
        if len(entries) != 1 or Path(entries[0][0]).suffix.lower() not in IMAGE | {".vrm"}:
            return None
        content = entries[0][1]
        digest = hashlib.sha256(content).digest()
        for p in list(self.items.values()):
            if p.kind in {"portrait", "vrm"}:
                src = p.root / p.model
                if src.is_file() and src.stat().st_size == len(content):
                    with src.open("rb") as f:
                        if hashlib.file_digest(f, "sha256").digest() == digest:
                            return p
        return None

    def import_assets(self, entries: list[tuple[str, bytes]]) -> Pack:
        if not entries or len(entries) > 1024 or sum(len(data) for _, data in entries) > MAX_BYTES:
            raise ValueError("请导入一个小于 256 MiB 的角色包")
        first, data = entries[0]
        slug = "local-" + secrets.token_hex(5)
        if len(entries) == 1 and first.lower().endswith(".zip"):
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                files = [f for f in z.infolist() if not f.is_dir() and not f.filename.startswith("__MACOSX/")]
                if len(files) > 1024 or sum(f.file_size for f in files) > MAX_BYTES:
                    raise ValueError("解压后超过 256 MiB 或 1024 个文件")
                entries = [
                    (f.filename, z.read(f)) for f in files if Path(f.filename).suffix.lower() in ALLOWED
                ]
        with tempfile.TemporaryDirectory(dir=self.root, prefix=".import-") as tmp:
            work = Path(tmp)
            for name, content in entries:
                if Path(name).suffix.lower() not in ALLOWED:
                    continue
                dst = safe_path(work, name)
                if dst.exists():
                    raise ValueError("包内有重复文件")
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_bytes(content)
            named = list(work.rglob("character.json"))
            if len(named) > 1:
                raise ValueError("一次只能导入一个角色")
            directory = named[0].parent if named else work
            meta = read_json(directory / "character.json", {})
            if meta.get("model"):
                model = safe_path(directory, meta["model"])
            else:
                vrms = [f for f in directory.rglob("*") if f.suffix.lower() == ".vrm"]
                if len(vrms) > 1:
                    raise ValueError("压缩包含有多个 VRM，请解压并选择其中一个 .vrm 文件")
                choices = (
                    list(directory.rglob("*.model3.json"))
                    or vrms
                    or [entry for entry in directory.rglob("*") if entry.suffix.lower() in IMAGE]
                )
                if len(choices) != 1:
                    raise ValueError("请选择 VRM、立绘或包含一个 model3.json 的完整文件夹或 ZIP")
                model = choices[0]
            if model.suffix.lower() == ".vrm":
                validate_vrm(model, directory / "original.png")
                kind = "vrm"
            elif model.suffix.lower() in IMAGE:
                check_image(model)
                kind = "portrait"
            else:
                validate_model(model)
                kind = "live2d"
            meta.update(id=slug, kind=kind, model=model.relative_to(directory).as_posix())
            meta.setdefault("name", model.name.split(".")[0][:48] or "新伙伴")
            (directory / "character.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
            pack = Pack.read(directory)
            for f, obj in [
                ("parameter_map", pack.initial.parameter_map),
                ("behavior", pack.initial.behavior.model_dump()),
                ("voice", pack.initial.voice.model_dump()),
            ]:
                (directory / (f + ".json")).write_text(json.dumps(obj, ensure_ascii=False, indent=2))
            (directory / "persona.md").write_text(pack.initial.persona)
            dest = self.root / slug
            shutil.move(directory, dest)
            pack.root = dest
            self.items[slug] = pack
            return pack
