import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from sqlalchemy import text

from app.core import metrics
from app.core.config import get_settings
from app.core.db import engine
from app.core.errors import install_error_handlers
from app.core.logging import RequestLogMiddleware, configure_logging
from app.routers import admin, assistant, auth, business, documents, hub, invites, invoices, knowledge, mail, mcp, projects, tokens, trust, workflows, workspaces
from app.services.llm import get_llm

settings = get_settings()
configure_logging(settings.log_level)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.environment != "test":
        from app.core.schema import upgrade_quietly

        upgrade_quietly()
        from app.services.index_sync import ensure_index

        try:
            ensure_index()
        except Exception:  # never block startup on this; /api/health/ready and the console show index state
            logging.getLogger("modai.index").exception("vector index check failed")
    yield


app = FastAPI(title="MODAI API", version="0.2.0", lifespan=lifespan)

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


@app.middleware("http")
async def csrf_guard(request: Request, call_next):
    """Cookie-authenticated, state-changing requests must carry a custom header.

    Browsers won't send custom headers cross-site without a CORS preflight, which our CORS policy
    only allows for configured origins. Combined with SameSite=Lax cookies this blocks CSRF.
    """
    # /api/mcp authenticates only with a bearer token (never cookies), so CSRF can't apply there.
    if request.method not in SAFE_METHODS and request.url.path.startswith("/api/") and request.url.path != "/api/mcp":
        if request.headers.get(settings.csrf_header) is None:
            return JSONResponse(status_code=403, content={"error": {"code": "csrf", "message": "Missing CSRF header."}})
    return await call_next(request)


@app.middleware("http")
async def prometheus_metrics(request: Request, call_next):
    import time

    started = time.monotonic()
    response = await call_next(request)
    route = request.scope.get("route")
    path = getattr(route, "path", None) or "unmatched"
    if path != "/metrics":
        metrics.HTTP_REQUESTS.labels(request.method, path, str(response.status_code)).inc()
        metrics.HTTP_LATENCY.labels(request.method, path).observe(time.monotonic() - started)
    return response


app.add_middleware(RequestLogMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
install_error_handlers(app)

for r in (auth, workspaces, projects, documents, knowledge, assistant, workflows, hub, admin, tokens, trust, invoices, business, invites, mail, mcp):
    app.include_router(r.router)


@app.get("/metrics", include_in_schema=False)
def prometheus():
    """Scraped by Prometheus on the internal network; the proxy never routes /metrics here."""
    if settings.task_backend == "rq":
        try:
            import redis
            from rq import Queue

            metrics.QUEUE_DEPTH.set(len(Queue("modai", connection=redis.Redis.from_url(settings.redis_url, socket_timeout=2))))
        except Exception:
            pass
    body, ctype = metrics.render()
    return Response(body, media_type=ctype)


@app.get("/api/health")
def health():
    with engine.connect() as conn:
        conn.execute(text("select 1"))
    return {"status": "ok", "llm_provider": get_llm().name, "embedding_provider": settings.embedding_provider}


@app.get("/api/health/ready")
def ready():
    """Readiness for installers and monitoring: every dependency, with the AI model reported separately.

    Returns 503 when a required dependency (database, queue, file storage) is down. The model server is
    reported but not required: without it, answers fall back to quoting retrieved passages.
    """
    import httpx

    from app.services import storage

    checks: dict[str, dict] = {}

    def run(name: str, fn) -> None:
        try:
            checks[name] = {"ok": True, **(fn() or {})}
        except Exception as exc:  # noqa: BLE001 - report any failure as not ready
            checks[name] = {"ok": False, "error": type(exc).__name__}

    def db():
        with engine.connect() as conn:
            conn.execute(text("select 1"))

    def queue():
        if settings.task_backend != "rq":
            return {"backend": settings.task_backend}
        import redis

        redis.Redis.from_url(settings.redis_url, socket_timeout=3).ping()
        return {"backend": "rq"}

    def files():
        storage.get_store().check()
        return {"backend": settings.storage_backend}

    def model():
        llm = get_llm()
        if llm.name != "modai" or llm.fixed:
            return {"provider": llm.name}
        r = httpx.get(f"{settings.modai_base_url.rstrip('/')}/models", timeout=5)
        r.raise_for_status()
        installed = [m.get("id") for m in r.json().get("data", [])]
        current = llm.current_model()
        if current not in installed:
            raise LookupError(f"model {current} not installed")
        return {"provider": "local-runtime", "model": current}

    for name, fn in (("database", db), ("queue", queue), ("storage", files), ("model", model)):
        run(name, fn)
    required_ok = all(checks[n]["ok"] for n in ("database", "queue", "storage"))
    status = "ok" if required_ok and checks["model"]["ok"] else ("degraded" if required_ok else "down")
    return JSONResponse(status_code=200 if required_ok else 503, content={"status": status, "checks": checks})
