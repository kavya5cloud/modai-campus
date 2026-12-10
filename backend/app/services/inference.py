"""Records every model call: a Prometheus sample and an InferenceLog row (no prompt or answer text)."""

import logging
import time
from collections.abc import Iterator

from app.core import metrics
from app.core.db import SessionLocal
from app.models import InferenceLog

log = logging.getLogger("modai.inference")


def record(kind: str, model: str, started: float, *, first_token: float | None = None, input_chars: int = 0, output_chars: int = 0, ok: bool = True) -> None:
    elapsed = time.monotonic() - started
    metrics.INFERENCE.labels(kind, model, str(ok).lower()).inc()
    metrics.INFERENCE_LATENCY.labels(kind, model).observe(elapsed)
    if first_token is not None:
        metrics.FIRST_TOKEN.labels(model).observe(first_token - started)
    try:
        with SessionLocal() as s:
            s.add(InferenceLog(
                kind=kind, model=model[:200], latency_ms=int(elapsed * 1000),
                first_token_ms=int((first_token - started) * 1000) if first_token is not None else None,
                input_chars=input_chars, output_chars=output_chars, ok=ok,
            ))
            s.commit()
    except Exception:  # telemetry must never break a user request
        log.exception("could not write inference log")


def timed_stream(kind: str, model: str, input_chars: int, gen: Iterator[str]) -> Iterator[str]:
    started, first, out, ok = time.monotonic(), None, 0, False
    try:
        for piece in gen:
            if first is None:
                first = time.monotonic()
            out += len(piece)
            yield piece
        ok = True
    finally:
        record(kind, model, started, first_token=first, input_chars=input_chars, output_chars=out, ok=ok)
