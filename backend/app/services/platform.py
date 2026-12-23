"""Operator settings, stored in the database and edited in the admin console.

Environment variables set the infrastructure (addresses, secrets, which model server). These settings
are the institution's policies, changed at runtime without a redeploy.
"""

import re
import time
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import SessionLocal
from app.models import CAMPUS_ROLES, PlatformSetting

# key: (default, validator description). 0 days means "keep forever".
DEFAULTS: dict[str, Any] = {
    "institution_name": "modAI",
    # "Talk to an engineer": an email, phone number or https link; public
    "engineer_contact": "https://calendly.com/kavyax888/talk-to-an-engineer",
    "registration_mode": "open",            # open | domains | closed (SSO or admin-created accounts only)
    "allowed_email_domains": [],            # for registration_mode = domains, e.g. ["campus.edu"]
    "default_campus_role": "student",       # role given to self-registered accounts
    "local_login_enabled": True,            # email + password sign-in (keep on for break-glass access)
    "chat_model": "",                       # empty: the MODAI_MODEL environment default
    "audit_ai_queries": True,               # record that a question was asked (never its text) and its sources
    "retention_conversations_days": 0,
    "retention_trash_days": 30,             # deleted documents are purged after this many days
    "retention_audit_days": 0,
    "retention_inference_logs_days": 90,
}

_CONTACT = re.compile(r"https://[^\s/@]+\.[^\s<>\"']{2,180}|[^\s@<>\"'?&:/]+@[^\s@<>\"'?&:/]+\.[a-zA-Z]{2,}|\+\d[\d ()-]{6,20}")

_cache: tuple[float, dict[str, Any]] | None = None
_TTL = 5.0


def _validate(key: str, value: Any) -> Any:
    default = DEFAULTS[key]
    if key == "registration_mode" and value not in ("open", "domains", "closed"):
        raise ValueError("registration_mode must be open, domains or closed")
    if key == "default_campus_role" and value not in CAMPUS_ROLES:
        raise ValueError(f"default_campus_role must be one of {', '.join(CAMPUS_ROLES)}")
    if key == "allowed_email_domains":
        if not isinstance(value, list) or not all(isinstance(d, str) and d.strip() for d in value):
            raise ValueError("allowed_email_domains must be a list of domains")
        return sorted({d.strip().lower().lstrip("@") for d in value})
    if key.startswith("retention_"):
        if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > 36500:
            raise ValueError(f"{key} must be a whole number of days (0 = keep forever)")
        return value
    if isinstance(default, bool) and not isinstance(value, bool):
        raise ValueError(f"{key} must be true or false")
    if isinstance(default, str) and not isinstance(value, str):
        raise ValueError(f"{key} must be text")
    if isinstance(value, str):
        value = value.strip()
        if key == "engineer_contact" and value and not _CONTACT.fullmatch(value):
            raise ValueError("Use an email address, a phone number with country code, or a link that starts with https://")
        value = value[:200]
    return value


def all_settings(db: Session | None = None) -> dict[str, Any]:
    global _cache
    now = time.monotonic()
    if _cache and now - _cache[0] < _TTL:
        return dict(_cache[1])

    def load(s: Session) -> dict[str, Any]:
        stored = {row.key: row.value for row in s.scalars(select(PlatformSetting)).all()}
        return {k: stored.get(k, v) for k, v in DEFAULTS.items()}

    if db is not None:
        values = load(db)
    else:
        with SessionLocal() as s:
            values = load(s)
    _cache = (now, values)
    return dict(values)


def get(key: str, db: Session | None = None) -> Any:
    return all_settings(db)[key]


def update(db: Session, changes: dict[str, Any], actor_id) -> dict[str, Any]:
    global _cache
    for key, value in changes.items():
        if key not in DEFAULTS:
            raise ValueError(f"Unknown setting: {key}")
        value = _validate(key, value)
        row = db.get(PlatformSetting, key)
        if row:
            row.value, row.updated_by = value, actor_id
        else:
            db.add(PlatformSetting(key=key, value=value, updated_by=actor_id))
    db.flush()
    _cache = None
    return all_settings(db)


def invalidate() -> None:
    global _cache
    _cache = None
