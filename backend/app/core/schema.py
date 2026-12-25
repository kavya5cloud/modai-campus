"""Brings the database up to this version of the code (AUTO_MIGRATE, on by default on Vercel).

There is no install step on Vercel to run `alembic upgrade head`, so the first request after an update
does it. The whole upgrade is one transaction behind a lock: it happens once, or not at all.
"""

import logging
import re
import threading
from pathlib import Path

from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import engine

log = logging.getLogger("modai.schema")
ROOT = Path(__file__).resolve().parents[2]
LOCK_ID = 7_342_002
_once = threading.Lock()


def code_version() -> str:
    found = [m[1] for p in (ROOT / "migrations" / "versions").glob("*.py") if (m := re.match(r"(\d{4})_", p.name))]
    return max(found)


def database_version(conn) -> str | None:
    if conn.scalar(text("SELECT to_regclass('alembic_version')")) is None:
        return None
    return conn.scalar(text("SELECT version_num FROM alembic_version"))


def upgrade_if_needed() -> bool:
    """True when it changed something. Never downgrades: an older version of the code leaves the database alone."""
    if not get_settings().auto_migrate:
        return False
    want = code_version()
    with _once:
        with engine.connect() as conn:
            have = database_version(conn)
        if have is not None and have >= want:
            return False
        from alembic import command
        from alembic.config import Config

        cfg = Config()
        cfg.set_main_option("script_location", str(ROOT / "migrations"))
        with engine.begin() as conn:
            # Held until the transaction ends, so it also works through a connection pooler.
            conn.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": LOCK_ID})
            have = database_version(conn)
            if have is not None and have >= want:
                return False
            cfg.attributes["connection"] = conn
            command.upgrade(cfg, "head")
        log.warning("database upgraded from %s to %s", have or "empty", want)
        return True


def upgrade_quietly() -> bool:
    """For start-up and error handling: a failure is logged, and the app still answers."""
    try:
        return upgrade_if_needed()
    except Exception:  # noqa: BLE001
        log.exception("the database could not be upgraded")
        return False
