"""On-prem behaviour: campus email domains, no external AI unless the operator allows it, S3 storage."""

import os
import uuid

import pytest

from app.core.config import get_settings
from app.services import llm as llm_mod
from tests.conftest import TEST_PASSWORD, make_client, signup


def test_campus_internal_email_domains_accepted():
    c, _ = signup("Asha Rao", email="Asha@Campus.Local")
    assert c.get("/api/auth/me").json()["user"]["email"] == "asha@campus.local"
    assert make_client().post("/api/auth/login", json={"email": "Asha@campus.local", "password": TEST_PASSWORD}).status_code == 200
    bad = make_client().post("/api/auth/register", json={"email": "asha@", "name": "X", "password": TEST_PASSWORD})
    assert bad.status_code == 422


@pytest.fixture
def fresh_llm(monkeypatch):
    def configure(**env):
        for k, v in env.items():
            monkeypatch.setenv(k, v)
        get_settings.cache_clear()
        llm_mod.environment_llm.cache_clear()
        return llm_mod.get_llm()

    yield configure
    monkeypatch.undo()
    get_settings.cache_clear()
    llm_mod.environment_llm.cache_clear()


def test_external_ai_blocked_unless_allowed(fresh_llm):
    assert fresh_llm(LLM_PROVIDER="anthropic", ANTHROPIC_API_KEY="sk-test", ALLOW_EXTERNAL_AI="false").name == "local"
    assert fresh_llm(LLM_PROVIDER="auto", ANTHROPIC_API_KEY="sk-test", ALLOW_EXTERNAL_AI="false", MODAI_BASE_URL="").name == "local"
    assert fresh_llm(LLM_PROVIDER="anthropic", ANTHROPIC_API_KEY="sk-test", ALLOW_EXTERNAL_AI="true").name == "anthropic"


def test_auto_prefers_campus_model_server(fresh_llm):
    llm = fresh_llm(LLM_PROVIDER="auto", ANTHROPIC_API_KEY="sk-test", ALLOW_EXTERNAL_AI="true", MODAI_BASE_URL="http://ollama:11434/v1")
    assert llm.name == "modai"


@pytest.mark.skipif(not os.environ.get("TEST_S3_ENDPOINT"), reason="set TEST_S3_ENDPOINT (and TEST_S3_ACCESS_KEY/SECRET_KEY) to test S3 storage")
def test_s3_store_roundtrip():
    from app.services.storage import S3Store

    store = S3Store(os.environ["TEST_S3_ENDPOINT"], os.environ["TEST_S3_ACCESS_KEY"], os.environ["TEST_S3_SECRET_KEY"], f"modai-test-{uuid.uuid4().hex[:8]}", "us-east-1")
    store.check()  # creates the bucket
    key = f"{uuid.uuid4()}/{uuid.uuid4().hex}"
    store.put(key, b"campus file")
    assert store.get(key) == b"campus file"
    store.delete(key)
    with pytest.raises(Exception):
        store.get(key)
