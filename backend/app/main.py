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
