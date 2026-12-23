import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from app.core.config import Settings
from app.core.db import engine
from app.core.errors import install_error_handlers


@pytest.mark.parametrize("scheme", ["postgres", "postgresql", "postgresql+psycopg"])
def test_database_url_forms(scheme):
    url = Settings(database_url=f"{scheme}://u@h:5432/db?sslmode=require").database_url
    assert url == "postgresql+psycopg://u@h:5432/db?sslmode=require"


def _get(eng, sql):
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/x")
    def x():
        with eng.connect() as conn:
            conn.execute(text(sql))

    r = TestClient(app, raise_server_exceptions=False).get("/x")
    return r.status_code, r.json()["error"]["code"]


def test_database_problems_are_named():
    down = create_engine("postgresql+psycopg://u@127.0.0.1:1/db")
    assert _get(down, "select 1") == (503, "database_unavailable")
    assert _get(engine, "select * from no_such_table") == (503, "database_not_ready")
    assert _get(engine, "select 1/0") == (500, "internal_error")
