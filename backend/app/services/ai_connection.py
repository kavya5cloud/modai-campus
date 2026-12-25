"""An AI model connected from the admin console, instead of environment variables.

The key is encrypted with SECRET_KEY before it is stored and is never sent back to a browser. Addresses
outside the organisation's own network are refused unless the operator allows external AI: questions and
the passages used to answer them go to whichever model is connected.
"""

import base64
import hashlib
import ipaddress
import json
import logging
import time
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import ON_VERCEL, get_settings
from app.core.db import SessionLocal
from app.core.errors import AppError
from app.models import PlatformSetting

log = logging.getLogger("modai.llm")
KEY = "_ai_connection"
_TTL = 5.0
_cache: tuple[float, dict | None] | None = None


def external_allowed() -> bool:
    return get_settings().allow_external_ai or ON_VERCEL


def _fernet() -> Fernet:
    secret = get_settings().secret_key
    if not secret:
        raise AppError("Set SECRET_KEY on the server first. modAI uses it to encrypt the key before storing it.")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"modai-ai-connection:" + secret.encode()).digest()))


def check_can_store(api_key: str) -> None:
    if api_key:
        _fernet()


def is_private(url: str) -> bool:
    host = urlsplit(url).hostname or ""
    if host == "localhost" or host.endswith((".local", ".lan", ".internal")) or "." not in host and ":" not in host:
        return True
    try:
        return ipaddress.ip_address(host).is_private
    except ValueError:
        return False


def check_address(provider: str, base_url: str) -> str:
    """Return a clean base URL, or explain what is wrong with it."""
    if provider == "openai_compatible":
        base_url = base_url.strip().rstrip("/")
        parts = urlsplit(base_url)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.query or parts.fragment:
            raise AppError("Enter the model server's address, such as https://models.example.com/v1.")
        if parts.scheme == "http" and not is_private(base_url):
            raise AppError("Use an https:// address, so the key and your questions are encrypted on the way.")
        external = not is_private(base_url)
    else:
        base_url, external = "", True
    if external and not external_allowed():
        raise AppError("External AI is turned off for this installation. Your operator can allow it with ALLOW_EXTERNAL_AI=true.", status_code=403, code="external_ai_off")
    return base_url


def save(db: Session, *, provider: str, base_url: str, model: str, api_key: str, actor_id) -> None:
    value = {"provider": provider, "base_url": base_url, "model": model, "key": _fernet().encrypt(api_key.encode()).decode() if api_key else ""}
    row = db.get(PlatformSetting, KEY)
    if row:
        row.value, row.updated_by = value, actor_id
    else:
        db.add(PlatformSetting(key=KEY, value=value, updated_by=actor_id))
    db.flush()
    invalidate()


def remove(db: Session) -> bool:
    row = db.get(PlatformSetting, KEY)
    if row:
        db.delete(row)
        db.flush()
    invalidate()
    return bool(row)


def stored(db: Session) -> dict | None:
    row = db.scalar(select(PlatformSetting).where(PlatformSetting.key == KEY))
    return dict(row.value) if row else None


def key_of(conn: dict) -> str:
    return _fernet().decrypt(conn["key"].encode()).decode() if conn.get("key") else ""


def invalidate() -> None:
    global _cache
    _cache = None


def build(provider: str, base_url: str, model: str, api_key: str):
    from app.services.llm import AnthropicLLM, ModaiRuntimeLLM

    s = get_settings()
    if provider == "anthropic":
        return AnthropicLLM(api_key, model, s.anthropic_effort, s.anthropic_refusal_fallbacks)
    return ModaiRuntimeLLM(base_url, model, api_key, fixed=True)


def active():
    """The connected model, or None. Re-read every few seconds, so a change reaches every process."""
    global _cache
    now = time.monotonic()
    if _cache and now - _cache[0] < _TTL:
        conn = _cache[1]
    else:
        try:
            with SessionLocal() as db:
                conn = stored(db)
        except Exception:  # noqa: BLE001 - without a database, fall back to the environment's model
            return None
        _cache = (now, conn)
    if not conn:
        return None
    signature = json.dumps(conn, sort_keys=True)
    if _built.get("signature") != signature:
        try:
            check_address(conn["provider"], conn["base_url"])
            llm = build(conn["provider"], conn["base_url"], conn["model"], key_of(conn))
        except (AppError, InvalidToken) as exc:
            log.error("the connected AI model can't be used: %s", exc if isinstance(exc, AppError) else "SECRET_KEY has changed, so enter the key again")
            llm = None
        _built.update(signature=signature, llm=llm)
    return _built["llm"]


_built: dict = {}
