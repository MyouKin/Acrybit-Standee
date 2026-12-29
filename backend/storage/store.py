"""Local per-character SQLite state. Secrets never enter serialised preferences."""

import hashlib
import json
import secrets
import sqlite3
from pathlib import Path
from threading import RLock

from backend.config import Preferences, Profile, SettingsUpdate


class Store:
    def __init__(self, root: Path):
        root.mkdir(parents=True, mode=0o700, exist_ok=True)
        self.lock = RLock()
        path = root / "acrybit.sqlite3"
        self.db = sqlite3.connect(path, check_same_thread=False, timeout=4)
        path.chmod(0o600)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS kv (id TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS turns (
               seq INTEGER PRIMARY KEY, character TEXT NOT NULL, role TEXT NOT NULL,
               content TEXT NOT NULL, created INTEGER DEFAULT (unixepoch())
            );
            CREATE INDEX IF NOT EXISTS history ON turns(character, seq DESC);
            CREATE TABLE IF NOT EXISTS performances (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, duration INTEGER NOT NULL,
                payload TEXT NOT NULL, created INTEGER DEFAULT (unixepoch())
            );
            CREATE TABLE IF NOT EXISTS motions (
               id TEXT PRIMARY KEY, character TEXT NOT NULL, name TEXT NOT NULL,
               payload TEXT NOT NULL, created INTEGER DEFAULT (unixepoch())
            );
        """)

    def close(self):
        with self.lock:
            self.db.close()

    def save_performance(self, uid: str, name: str, duration: int, payload: str):
        with self.lock, self.db:
            self.db.execute(
                "INSERT INTO performances (id,name,duration,payload) VALUES (?,?,?,?)",
                (uid, name, duration, payload),
            )

    def performances(self):
        with self.lock:
            rows = self.db.execute("SELECT id,name,duration FROM performances ORDER BY rowid DESC")
            return [dict(row) for row in rows]

    def performance(self, uid: str):
        with self.lock:
            row = self.db.execute("SELECT payload FROM performances WHERE id=?", (uid,)).fetchone()
            return row[0] if row else None

    def delete_performance(self, uid: str):
        with self.lock, self.db:
            return self.db.execute("DELETE FROM performances WHERE id=?", (uid,)).rowcount

    def get(self, key: str, default=None):
        with self.lock:
            row = self.db.execute("SELECT value FROM kv WHERE id=?", (key,)).fetchone()
            return json.loads(row[0]) if row else default

    def put(self, key: str, value):
        with self.lock, self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO kv VALUES(?,?)",
                (key, json.dumps(value, ensure_ascii=False, allow_nan=False)),
            )

    def preferences(self) -> Preferences:
        return Preferences.model_validate(self.get("prefs", {}))

    @staticmethod
    def _secret_key(kind: str, provider) -> str:
        # Bind credentials to the exact configured endpoint and service.
        fingerprint = hashlib.sha256((provider.provider + "/" + provider.base_url).encode()).hexdigest()
        return f"secret:{kind}:{fingerprint}"

    def secret(self, kind: str, provider) -> str:
        return self.get(self._secret_key(kind, provider), "")

    def public_settings(self):
        prefs = self.preferences()
        return {
            **prefs.model_dump(),
            "llm_key_set": bool(self.secret("llm", prefs.llm)),
            "speech_key_set": bool(self.secret("speech", prefs.speech)),
        }

    def configure(self, cfg: SettingsUpdate):
        with self.lock:
            for kind in ("llm", "speech"):
                key = getattr(cfg, kind + "_key")
                if key is not None:
                    self.put(self._secret_key(kind, getattr(cfg, kind)), key.strip())
            self.put("prefs", cfg.model_dump(exclude={"llm_key", "speech_key"}))
            return self.public_settings()

    def profile(self, slug: str, initial: Profile) -> Profile:
        return Profile.model_validate(self.get("profile:" + slug, initial.model_dump()))

    def save_profile(self, slug: str, profile: Profile):
        self.put("profile:" + slug, profile.model_dump())

    def history(self, slug: str, limit=50) -> list[dict]:
        with self.lock:
            rows = self.db.execute(
                "SELECT seq, role, content, created FROM turns WHERE character=? ORDER BY seq DESC LIMIT ?",
                (slug, limit),
            ).fetchall()
        return [dict(row) for row in reversed(rows)]

    def append_turn(self, slug: str, user: str, reply: str):
        with self.lock, self.db:
            self.db.executemany(
                "INSERT INTO turns(character,role,content) VALUES (?,?,?)",
                [(slug, "user", user), (slug, "assistant", reply)],
            )

    def clear_history(self, slug: str):
        with self.lock, self.db:
            self.db.execute("DELETE FROM turns WHERE character=?", (slug,))

    def save_motion(self, slug: str, motion) -> str:
        uid = secrets.token_hex(8)
        with self.lock, self.db:
            self.db.execute(
                "INSERT INTO motions(id,character,name,payload) VALUES(?,?,?,?)",
                (uid, slug, motion.name, motion.model_dump_json()),
            )
        return uid

    def motions(self, slug: str):
        with self.lock:
            rows = self.db.execute(
                "SELECT id,payload FROM motions WHERE character=? ORDER BY rowid DESC", (slug,)
            ).fetchall()
        return [{"id": row[0], "motion": json.loads(row[1])} for row in rows]

    def delete_motion(self, slug: str, uid: str):
        with self.lock, self.db:
            self.db.execute("DELETE FROM motions WHERE character=? AND id=?", (slug, uid))
