from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import engine
from app.core.errors import install_error_handlers
from app.core.logging import RequestLogMiddleware, configure_logging
from app.routers import assistant, auth, documents, knowledge, projects, workflows, workspaces
from app.services.llm import get_llm

settings = get_settings()
configure_logging(settings.log_level)

app = FastAPI(title="MODAI API", version="0.1.0")

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


@app.middleware("http")
async def csrf_guard(request: Request, call_next):
    """Cookie-authenticated, state-changing requests must carry a custom header.

    Browsers won't send custom headers cross-site without a CORS preflight, which our CORS policy
    only allows for configured origins. Combined with SameSite=Lax cookies this blocks CSRF.
    """
    if request.method not in SAFE_METHODS and request.url.path.startswith("/api/"):
        if request.headers.get(settings.csrf_header) is None:
            return JSONResponse(status_code=403, content={"error": {"code": "csrf", "message": "Missing CSRF header."}})
    return await call_next(request)


app.add_middleware(RequestLogMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
install_error_handlers(app)

for r in (auth, workspaces, projects, documents, knowledge, assistant, workflows):
    app.include_router(r.router)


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
        if llm.name != "modai":
            return {"provider": llm.name}
        r = httpx.get(f"{settings.modai_base_url.rstrip('/')}/models", timeout=5)
        r.raise_for_status()
        installed = [m.get("id") for m in r.json().get("data", [])]
        if settings.modai_model not in installed:
            raise LookupError(f"model {settings.modai_model} not installed")
        return {"provider": "local-runtime", "model": settings.modai_model}

    for name, fn in (("database", db), ("queue", queue), ("storage", files), ("model", model)):
        run(name, fn)
    required_ok = all(checks[n]["ok"] for n in ("database", "queue", "storage"))
    status = "ok" if required_ok and checks["model"]["ok"] else ("degraded" if required_ok else "down")
    return JSONResponse(status_code=200 if required_ok else 503, content={"status": status, "checks": checks})
