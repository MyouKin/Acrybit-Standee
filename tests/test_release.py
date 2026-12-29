"""The source release has no runtime data. Run these checks on the checkout or an extracted archive."""

from __future__ import annotations

import re
import shutil
import tarfile
from hashlib import sha256
from pathlib import PurePosixPath
from urllib.parse import urlsplit

import pytest

from scripts.desktop import android_signing
from scripts.package import ROOT, VERSION, build, check_versions, sources
from scripts.portable import public_files


def test_tag_signing_and_tracker_boundaries(tmp_path, monkeypatch):
    check_versions("v" + VERSION)
    with pytest.raises(ValueError, match="标签"):
        check_versions("v" + VERSION + ".1")
    store = tmp_path / "private.jks"
    store.touch()
    monkeypatch.setenv("ACRYBIT_KEYSTORE", str(store))
    monkeypatch.setenv("ACRYBIT_KEY_ALIAS", "probe")
    monkeypatch.setenv("ACRYBIT_STORE_PASSWORD", "fixture")
    monkeypatch.delenv("ACRYBIT_KEY_PASSWORD", raising=False)
    signing = android_signing(True)
    assert signing["ACRYBIT_KEY_PASSWORD"] == "fixture"
    with pytest.raises(SystemExit, match="KEYSTORE"):
        android_signing(True)

    app = tmp_path / "portable"
    (app / "vision").mkdir(parents=True)
    task = app / "vision/face_landmarker.task"
    task.write_bytes(b"pinned")
    manifest = {task.name: sha256(task.read_bytes()).hexdigest()}
    public_files(app, manifest)
    with pytest.raises(ValueError, match="私有"):
        public_files(app, {})
    task.write_bytes(b"altered")
    with pytest.raises(ValueError, match="校验"):
        public_files(app, manifest)
    task.unlink()
    shutil.copy(store, app)
    with pytest.raises(ValueError, match="私有"):
        public_files(app, {})


def test_reproducible_archive_and_permissions(tmp_path):
    first = tmp_path / "one.tar.gz"
    second = tmp_path / "two.tar.gz"
    count, digest = build(dest=first)
    assert count > 100
    assert (count, digest) == build(dest=second)
    assert digest == sha256(first.read_bytes()).hexdigest()
    assert first.with_suffix(".gz.sha256").read_text() == f"{digest}  one.tar.gz\n"
    with tarfile.open(first) as archive:
        members = archive.getmembers()
        assert [m.name for m in members] == [
            "Acrybit/" + p.relative_to(ROOT).as_posix() for p in sources(ROOT)
        ]
        for m in members:
            name = PurePosixPath(m.name)
            assert m.isfile() and not name.is_absolute() and ".." not in name.parts
            assert not set(name.parts) & {".local", ".venv", "node_modules", "dist", "memory", ".git"}
            assert not name.name.lower().startswith(("live2dcubismcore", "cubismsdkforweb"))
            assert name.suffix.lower() not in {
                ".zip",
                ".png",
                ".jpg",
                ".gguf",
                ".psd",
                ".moc3",
                ".cmo3",
                ".vrm",
                ".acrysdk",
                ".acrymotion",
                ".vrma",
                ".bvh",
                ".task",
                ".jks",
                ".keystore",
                ".onnx",
                ".wasm",
                ".sqlite3",
            }
            assert m.mode == (0o755 if m.name.endswith(".sh") else 0o644)
            assert m.mtime == m.uid == m.gid == 0


def test_private_data_and_symlinks_are_not_packed(tmp_path):
    root = tmp_path / "copy"
    for path in sources(ROOT):
        target = root / path.relative_to(ROOT)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)
    public = list(sources(root))
    secret = tmp_path / "local.py"
    secret.write_text("private")
    for path in (
        ".local/user/private.py",
        "docs/calibration.json",
        "backend/.env.py",
        "characters/personal/character.json",
        "frontend/src/dist/private.ts",
    ):
        target = root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("private")
    assert list(sources(root)) == public
    link = root / "backend/outside.py"
    try:
        link.symlink_to(secret)
    except OSError as exc:
        if getattr(exc, "winerror", None) == 1314:
            pytest.skip("This Windows account cannot create symlinks")
        raise
    with pytest.raises(ValueError, match="outside"):
        list(sources(root))
    link.unlink()
    (root / "docs").rename(root / "old-docs")
    (root / "docs").symlink_to(root / "old-docs", target_is_directory=True)
    with pytest.raises(ValueError, match="docs"):
        list(sources(root))


def test_documentation_links_stay_valid_in_source_release():
    paths = set(sources(ROOT))
    folders = {folder for path in paths for folder in path.parents if folder.is_relative_to(ROOT)}
    for md in paths:
        if md.suffix != ".md":
            continue
        for ref in re.findall(r"\]\(([^)]+)\)", md.read_text()):
            url = urlsplit(ref)
            if url.scheme:
                continue
            dest = (md.parent / url.path).resolve() if url.path else md
            assert dest in paths | folders, (md.name, ref)
            if url.fragment:
                slugs = [
                    re.sub(r"[^\w \-]", "", h.lower()).replace(" ", "-")
                    for h in re.findall(r"^#+ (.+)$", dest.read_text(), re.MULTILINE)
                ]
                assert url.fragment in slugs, (md.name, ref)
