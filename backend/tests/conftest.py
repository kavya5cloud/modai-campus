import os
import secrets
import tempfile

# Point DATABASE_URL at a throwaway database. With no password in the URL, the
# driver reads PGPASSWORD (or ~/.pgpass), so no credential lives in the repo.
os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://modai@localhost:5432/modai_test")
os.environ["TASK_BACKEND"] = "sync"
os.environ["LLM_PROVIDER"] = "local"
os.environ["EMBEDDING_PROVIDER"] = "hash"
os.environ["STORAGE_DIR"] = tempfile.mkdtemp(prefix="modai-test-")
os.environ["ENVIRONMENT"] = "test"

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core.db import Base, engine  # noqa: E402
from app.core.security import login_limiter  # noqa: E402
from app.main import app  # noqa: E402

# Test accounts get a fresh random password on every run.
TEST_PASSWORD = secrets.token_urlsafe(18)
OTHER_PASSWORD = secrets.token_urlsafe(18)


@pytest.fixture(scope="session", autouse=True)
def _schema():
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "migrations"))
    command.upgrade(cfg, "head")  # exercises the real migrations
    yield


@pytest.fixture(autouse=True)
def _clean():
    yield
    tables = ", ".join(t.name for t in Base.metadata.sorted_tables)
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {tables} CASCADE"))
    login_limiter.reset()
    from app.services import ai_connection, platform

    platform.invalidate()
    ai_connection.invalidate()


def make_client() -> TestClient:
    c = TestClient(app)
    c.headers["x-requested-with"] = "modai"
    return c


def signup(name="Ada Lovelace", email=None, password=None):
    password = password or TEST_PASSWORD
    c = make_client()
    email = email or f"{name.split()[0].lower()}@example.com"
    r = c.post("/api/auth/register", json={"email": email, "name": name, "password": password})
    assert r.status_code == 201, r.text
    ws = c.get("/api/auth/me").json()["workspaces"][0]["id"]
    return c, ws


@pytest.fixture
def user():
    return signup()


def team(owner_client, *others, roles=None):
    """Create a team workspace owned by owner_client and add others (clients) by email."""
    ws = owner_client.post("/api/workspaces", json={"name": "Team"}).json()["id"]
    for i, other in enumerate(others):
        email = other.get("/api/auth/me").json()["user"]["email"]
        role = (roles or [])[i] if roles and i < len(roles) else "editor"
        r = owner_client.post(f"/api/workspaces/{ws}/members", json={"email": email, "role": role})
        assert r.status_code == 201, r.text
    return ws


def sse_events(response) -> list[dict]:
    import json

    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
