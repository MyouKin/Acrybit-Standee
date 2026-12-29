"""Portable state for personal migrations. Never copy raw SQLite pages or WAL files."""

import json
import sqlite3
from pathlib import Path

from backend.config import Preferences, Profile


def snapshot(home: Path) -> dict:
    # A single read transaction also covers the WAL of a running desktop.
    uri = (home / "acrybit.sqlite3").resolve().as_uri() + "?mode=ro"
    db = sqlite3.connect(uri, uri=True, timeout=5)
    try:
        db.execute("BEGIN")
        rows = db.execute(
            "SELECT id,value FROM kv WHERE id IN ('prefs','visuals','display') OR id LIKE 'profile:%'"
        )
        kv = {k: json.loads(v) for k, v in rows}
        kv["prefs"] = Preferences.model_validate(kv.get("prefs", {})).model_dump()
        if kv["prefs"]["llm"]["provider"] == "local":
            kv["prefs"]["llm"]["model"] = ""
        for key, value in kv.items():
            if key.startswith("profile:"):
                kv[key] = Profile.model_validate(value).model_dump()
        for camera in ("front", "rear"):
            kv.get("visuals", {}).get(camera, {}).pop("id", None)
        motions = db.execute("SELECT id,character,name,payload,created FROM motions ORDER BY id").fetchall()
        return {"kv": kv, "motions": motions}
    finally:
        db.close()


def restore(home: Path, state: dict):
    """Restore the local settings without opening a model or using the old path hash."""
    from backend.behavior.motion import Motion
    from backend.persona.packs import Library, validate_model
    from backend.storage.store import Store

    if (home / "acrybit.sqlite3").exists():
        raise FileExistsError("目标数据库已存在")
    library = Library(home)
    if library.errors:
        raise ValueError(f"角色包校验失败 {library.errors}")
    for pack in library.items.values():
        if pack.kind == "live2d":
            validate_model(pack.root / pack.model)
    kv = state["kv"]
    prefs = Preferences.model_validate(kv["prefs"])
    if prefs.selected not in library.items:
        raise ValueError("迁移包缺少当前角色")
    if prefs.llm.provider == "local":
        # Keep all sampling and context settings. A user can select weights later.
        prefs.llm.provider = "mock"
        prefs.llm.model = ""
    store = Store(home)
    try:
        with store.db:
            for key, value in kv.items():
                if key == "prefs":
                    value = prefs.model_dump()
                elif key.startswith("profile:"):
                    value = Profile.model_validate(value).model_dump()
                elif key not in {"display", "visuals"}:
                    raise ValueError("未知配置项")
                store.db.execute(
                    "INSERT INTO kv VALUES (?,?)",
                    (key, json.dumps(value, ensure_ascii=False, allow_nan=False)),
                )
            for row in state["motions"]:
                Motion.model_validate_json(row[3])
                store.db.execute(
                    "INSERT INTO motions(id,character,name,payload,created) VALUES(?,?,?,?,?)", row
                )
        if store.db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("配置数据库校验未通过")
        print(
            f"角色 {prefs.selected} · 动作 {len(state['motions'])} 条 · 对话 {prefs.llm.provider}", flush=True
        )
    finally:
        store.close()
