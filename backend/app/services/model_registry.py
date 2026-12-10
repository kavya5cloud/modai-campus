"""Local model management through Ollama's native API (the chat endpoint itself is OpenAI-compatible /v1).

Downloads run in the worker (they can take a long time); progress is kept in Redis so the admin
console can show it. Nothing here ever sends campus data anywhere: a pull only downloads weights
from the model registry, through MODEL_DOWNLOAD_PROXY when the campus requires one.
"""

import json
import logging
import re
import time

import httpx

from app.core.config import get_settings

log = logging.getLogger("modai.models")
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9._\-/]{0,120}(:[a-zA-Z0-9._\-]{1,60})?$")

# Suggestions shown in the console. Operators may pull any model their licence review allows.
CATALOGUE = [
    {"name": "granite3.3:2b", "purpose": "chat", "size_gb": 1.5, "hardware": "CPU", "licence": "Apache-2.0",
     "note": "Default on CPU-only servers. Fast, good at grounded answers with citations."},
    {"name": "granite3.3:8b", "purpose": "chat", "size_gb": 4.9, "hardware": "GPU (8 GB+) or strong CPU", "licence": "Apache-2.0",
     "note": "Default on GPU servers. Better reasoning and writing."},
    {"name": "qwen3:4b", "purpose": "chat", "size_gb": 2.6, "hardware": "CPU or small GPU", "licence": "Apache-2.0",
     "note": "Multilingual alternative."},
    {"name": "granite-embedding:30m", "purpose": "embedding", "size_gb": 0.06, "hardware": "CPU", "licence": "Apache-2.0",
     "note": "Default embedding model (384 dimensions, English)."},
    {"name": "granite-embedding:278m", "purpose": "embedding", "size_gb": 0.56, "hardware": "CPU", "licence": "Apache-2.0",
     "note": "Multilingual embeddings (768 dimensions). Set EMBEDDING_MODEL and EMBEDDING_DIM=768; the index rebuilds itself."},
]


def native_url() -> str:
    base = get_settings().modai_base_url.rstrip("/")
    return base[: -len("/v1")] if base.endswith("/v1") else base


def valid_name(name: str) -> bool:
    return bool(NAME_RE.match(name or ""))


def installed() -> list[dict]:
    r = httpx.get(f"{native_url()}/api/tags", timeout=10)
    r.raise_for_status()
    out = []
    for m in r.json().get("models", []):
        d = m.get("details") or {}
        out.append({
            "name": m.get("name"), "size_bytes": m.get("size"), "modified_at": m.get("modified_at"),
            "family": d.get("family"), "parameters": d.get("parameter_size"), "quantization": d.get("quantization_level"),
        })
    return out


def loaded() -> list[str]:
    try:
        r = httpx.get(f"{native_url()}/api/ps", timeout=5)
        r.raise_for_status()
        return [m.get("name") for m in r.json().get("models", [])]
    except httpx.HTTPError:
        return []


def delete(name: str) -> None:
    r = httpx.request("DELETE", f"{native_url()}/api/delete", json={"model": name}, timeout=30)
    if r.status_code == 404:
        raise LookupError(name)
    r.raise_for_status()


# ---------------------------------------------------------------- pulls with progress

_local_progress: dict[str, dict] = {}


def _redis():
    s = get_settings()
    if s.task_backend != "rq":
        return None
    import redis

    return redis.Redis.from_url(s.redis_url, socket_timeout=3)


def set_progress(name: str, state: dict) -> None:
    state = {**state, "name": name, "updated": time.time()}
    r = _redis()
    if r is None:
        _local_progress[name] = state
    else:
        r.set(f"modai:pull:{name}", json.dumps(state), ex=86400)


def progress() -> list[dict]:
    r = _redis()
    if r is None:
        return list(_local_progress.values())
    out = []
    for key in r.scan_iter("modai:pull:*"):
        raw = r.get(key)
        if raw:
            out.append(json.loads(raw))
    return sorted(out, key=lambda p: -p.get("updated", 0))


def pull(name: str) -> None:
    """Worker job. Streams Ollama's pull progress into Redis."""
    set_progress(name, {"status": "starting", "completed": 0, "total": 0, "done": False})
    try:
        with httpx.Client(timeout=httpx.Timeout(None, connect=10)) as c:
            with c.stream("POST", f"{native_url()}/api/pull", json={"model": name, "stream": True}) as resp:
                resp.raise_for_status()
                last = 0.0
                for line in resp.iter_lines():
                    if not line:
                        continue
                    ev = json.loads(line)
                    if "error" in ev:
                        raise RuntimeError(ev["error"])
                    if time.monotonic() - last > 1 or ev.get("status") == "success":
                        last = time.monotonic()
                        set_progress(name, {
                            "status": ev.get("status", ""), "completed": ev.get("completed", 0), "total": ev.get("total", 0),
                            "done": ev.get("status") == "success",
                        })
    except Exception as exc:  # noqa: BLE001 - surface any failure in the console
        log.warning("model pull failed: %s", exc)
        set_progress(name, {"status": "failed", "error": str(exc)[:300], "done": True, "failed": True})
