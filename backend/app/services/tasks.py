"""Background task dispatch.

- "thread": in-process thread pool (default; single-node dev).
- "rq": Redis Queue; run workers with `rq worker modai` (see docker-compose.yml).
- "sync": run inline (tests).
Task functions must be importable module-level callables that take only JSON-serialisable args.
"""

import importlib
import logging
from concurrent.futures import ThreadPoolExecutor

from app.core.config import get_settings

log = logging.getLogger("modai.tasks")
_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="modai-task")


def _resolve(path: str):
    module, fn = path.rsplit(".", 1)
    return getattr(importlib.import_module(module), fn)


def _run(path: str, *args) -> None:
    try:
        _resolve(path)(*args)
    except Exception:
        log.exception("task failed: %s", path)


def enqueue(path: str, *args, timeout: int = 1800) -> None:
    backend = get_settings().task_backend
    if backend == "sync":
        _resolve(path)(*args)
    elif backend == "rq":
        from redis import Redis
        from rq import Queue

        Queue("modai", connection=Redis.from_url(get_settings().redis_url)).enqueue(path, *args, job_timeout=timeout)
    else:
        _pool.submit(_run, path, *args)
