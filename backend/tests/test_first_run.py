"""What a new installation needs: a database that sets itself up, files without a disk, invites, an AI connection."""

import csv
import io
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, text

from app.core import schema
from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.models import AuditEvent, FileBlob, Invite, PlatformSetting
from app.services import ai_connection, storage
from app.services import llm as llm_mod
from tests.conftest import make_client, signup


@pytest.fixture
def settings(monkeypatch):
    s = get_settings()

    def change(**kw):
        for k, v in kw.items():
            monkeypatch.setattr(s, k, v)

    return change


# ---------------------------------------------------------------- database


@pytest.fixture
def empty_db(monkeypatch, settings):
    name = "modai_first_run"
    admin = engine.execution_options(isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        c.execute(text(f"DROP DATABASE IF EXISTS {name}"))
        c.execute(text(f"CREATE DATABASE {name}"))
    eng = create_engine(engine.url.set(database=name))
    monkeypatch.setattr(schema, "engine", eng)
    settings(auto_migrate=True)
    yield eng
    eng.dispose()
    with admin.connect() as c:
        c.execute(text(f"DROP DATABASE {name}"))


def tables(eng):
    with eng.connect() as c:
        return set(c.scalars(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).all())


def test_empty_database_sets_itself_up_once(empty_db):
    assert schema.upgrade_if_needed() is True
    assert tables(empty_db) == tables(engine)
    with empty_db.connect() as c:
        assert schema.database_version(c) == schema.code_version()
    assert schema.upgrade_if_needed() is False


def test_older_database_is_upgraded_and_keeps_its_data(empty_db):
    schema.upgrade_if_needed()
    with empty_db.begin() as c:
        c.execute(text("DROP TABLE business_profiles; DROP TABLE invites; DROP TABLE file_blobs; UPDATE alembic_version SET version_num = '0005'"))
        c.execute(text("INSERT INTO platform_settings (key, value, updated_at) VALUES ('kept', '1', now())"))
    assert schema.upgrade_if_needed() is True
    assert {"invites", "file_blobs", "business_profiles"} <= tables(empty_db)
    with empty_db.connect() as c:
        assert c.scalar(text("SELECT count(*) FROM platform_settings WHERE key = 'kept'")) == 1


def test_newer_database_is_left_alone(empty_db):
    schema.upgrade_if_needed()
    with empty_db.begin() as c:
        c.execute(text("UPDATE alembic_version SET version_num = '9999'"))
    assert schema.upgrade_if_needed() is False


def test_a_failed_upgrade_changes_nothing_and_does_not_crash(empty_db):
    with empty_db.begin() as c:
        c.execute(text("CREATE TABLE file_blobs (x int)"))  # makes the last migration fail
    assert schema.upgrade_quietly() is False
    assert tables(empty_db) == {"file_blobs"}


# ---------------------------------------------------------------- files in the database


def test_files_can_live_in_the_database(settings):
    settings(storage_backend="database")
    storage.get_store.cache_clear()
    try:
        c, ws = signup()
        base = f"/api/workspaces/{ws}/knowledge/sources"
        r = c.post(base, files={"files": ("notes.txt", b"The office opens at nine.", "text/plain")})
        assert r.status_code == 201, r.text
        assert r.json()[0]["status"] == "ready"
        with SessionLocal() as db:
            assert [b.data for b in db.query(FileBlob)] == [b"The office opens at nine."]
        assert c.get("/api/health/ready").json()["checks"]["storage"]["ok"] is True
        assert c.delete(f"{base}/{r.json()[0]['id']}").status_code == 204
        with SessionLocal() as db:
            assert db.query(FileBlob).count() == 0
    finally:
        storage.get_store.cache_clear()


# ---------------------------------------------------------------- invites


def team(c):
    return c.post("/api/workspaces", json={"name": "Studio"}).json()["id"]


def test_invite_link_adds_a_member_with_its_role():
    owner, personal = signup()
    ws = team(owner)
    assert owner.post(f"/api/workspaces/{personal}/invites", json={}).status_code == 400
    made = owner.post(f"/api/workspaces/{ws}/invites", json={"role": "viewer"}).json()
    listed = owner.get(f"/api/workspaces/{ws}/invites").json()
    assert "token" not in listed[0] and listed[0]["role"] == "viewer"

    body = {"token": made["token"]}
    assert make_client().post("/api/invites/preview", json=body).json() == {"workspace": "Studio", "role": "viewer", "invited_by": "Ada Lovelace"}
    assert make_client().post("/api/invites/accept", json=body).status_code == 401
    guest, _ = signup("Grace Hopper")
    for _ in range(2):  # the second time changes nothing
        assert guest.post("/api/invites/accept", json=body).json() == {"workspace_id": ws}
    assert [m["role"] for m in owner.get(f"/api/workspaces/{ws}/members").json()] == ["owner", "viewer"]
    assert owner.get(f"/api/workspaces/{ws}/invites").json()[0]["uses"] == 1
    # A viewer can neither see nor make links, and an owner's own link can't lower their role.
    assert guest.get(f"/api/workspaces/{ws}/invites").status_code == 403
    assert guest.post(f"/api/workspaces/{ws}/invites", json={}).status_code == 403
    owner.post("/api/invites/accept", json=body)
    assert owner.get(f"/api/workspaces/{ws}/members").json()[0]["role"] == "owner"


def test_invites_stop_working():
    owner, _ = signup()
    ws = team(owner)
    guest, _ = signup("Grace Hopper")
    url = f"/api/workspaces/{ws}/invites"
    assert owner.post(url, json={"role": "owner"}).status_code == 422

    revoked = owner.post(url, json={}).json()
    other = team(guest)
    assert guest.delete(f"/api/workspaces/{other}/invites/{revoked['id']}").status_code == 404
    assert owner.delete(f"{url}/{revoked['id']}").status_code == 204
    expired = owner.post(url, json={}).json()
    with SessionLocal() as db:
        db.get(Invite, __import__("uuid").UUID(expired["id"])).expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    for t in (revoked["token"], expired["token"], "x" * 43):
        assert guest.post("/api/invites/accept", json={"token": t}).status_code == 404

    # A link made by someone who has since lost the right to invite people is dead too.
    guest.post("/api/invites/accept", json={"token": owner.post(url, json={"role": "admin"}).json()["token"]})
    link = guest.post(url, json={"role": "admin"}).json()["token"]
    m = [m for m in owner.get(f"/api/workspaces/{ws}/members").json() if m["role"] == "admin"][0]
    owner.patch(f"/api/workspaces/{ws}/members/{m['id']}", json={"role": "viewer"})
    assert make_client().post("/api/invites/preview", json={"token": link}).status_code == 404


# ---------------------------------------------------------------- AI connection

URL = "/api/admin/ai-connection"


@pytest.fixture
def replies(monkeypatch):
    calls = []

    def stream(self, model, system, messages, max_tokens):
        calls.append((self.base_url, model, self.api_key))
        if self.api_key == "bad":
            raise llm_mod.LLMError("The model server rejected the key.")
        yield "ready"

    monkeypatch.setattr(llm_mod.ModaiRuntimeLLM, "_stream", stream)
    return calls


def test_ai_connection_is_tested_encrypted_and_used(settings, replies):
    settings(secret_key="k" * 40, allow_external_ai=True)
    c, _ = signup()
    body = {"provider": "openai_compatible", "base_url": "https://models.example.com/v1/", "model": "big-1", "api_key": "bad"}
    r = c.put(URL, json=body)
    assert r.status_code == 400 and "rejected the key" in r.text
    assert c.get(URL).json()["connected"] is None

    r = c.put(URL, json={**body, "api_key": "sk-secret-123"})
    assert r.json()["connected"] == {"provider": "openai_compatible", "base_url": "https://models.example.com/v1", "model": "big-1", "has_key": True}
    assert "sk-secret" not in r.text + c.get(URL).text
    with SessionLocal() as db:
        assert "sk-secret" not in str(db.get(PlatformSetting, ai_connection.KEY).value)
        assert "sk-secret" not in str([e.details for e in db.query(AuditEvent)])
    assert c.get("/api/health").json()["llm_provider"] == "modai"
    assert ai_connection.active().complete("s", [{"role": "user", "content": "q"}]) == "ready"

    # The key can be kept when only the model changes, but is never sent to a different address.
    assert c.put(URL, json={**body, "model": "big-2", "api_key": ""}).status_code == 200
    assert replies[-1] == ("https://models.example.com/v1", "big-2", "sk-secret-123")
    c.put(URL, json={**body, "base_url": "https://elsewhere.example.com/v1", "api_key": ""})
    assert replies[-1] == ("https://elsewhere.example.com/v1", "big-1", "")

    assert c.delete(URL).json()["connected"] is None
    assert c.get("/api/health").json()["llm_provider"] == "local"


def test_ai_connection_rules(settings, replies):
    c, _ = signup()
    cloud = {"provider": "openai_compatible", "base_url": "https://models.example.com/v1", "model": "m", "api_key": "k"}
    settings(secret_key="k" * 40, allow_external_ai=False)
    assert c.put(URL, json=cloud).json()["error"]["code"] == "external_ai_off"
    assert c.put(URL, json={"provider": "anthropic", "model": "m", "api_key": "k"}).status_code == 403
    assert c.put(URL, json={**cloud, "base_url": "http://10.0.0.5:11434/v1"}).status_code == 200
    settings(allow_external_ai=True)
    for bad in ("http://models.example.com/v1", "ftp://x.com", "https://user:pw@x.com", "nonsense"):
        assert c.put(URL, json={**cloud, "base_url": bad}).status_code == 400
    settings(secret_key="")
    assert "SECRET_KEY" in c.put(URL, json=cloud).text
    person, _ = signup("Grace Hopper")
    assert person.get(URL).status_code == 403 and person.put(URL, json=cloud).status_code == 403


def test_a_changed_secret_key_falls_back(settings, replies):
    settings(secret_key="k" * 40, allow_external_ai=True)
    c, _ = signup()
    c.put(URL, json={"provider": "openai_compatible", "base_url": "https://models.example.com/v1", "model": "m", "api_key": "k"})
    settings(secret_key="z" * 40)
    ai_connection._built.clear()
    assert c.get("/api/health").json()["llm_provider"] == "local"
    assert c.get(URL).json()["working"] is False


# ---------------------------------------------------------------- getting started


def test_getting_started_follows_what_exists():
    c, ws = signup()
    base = f"/api/workspaces/{ws}"
    assert c.get(f"{base}/onboarding").json() == {"business": False, "content": False, "asked": False, "invoice": False, "team": False, "ai": False}
    assert c.post(f"{base}/examples").json() == {"created": 3}
    assert c.post(f"{base}/examples").json() == {"created": 0}
    hits = c.get(f"{base}/knowledge/search", params={"q": "How many days of paid leave?"}).json()
    assert "Leave policy" in str(hits[0])
    team(c)
    assert c.get(f"{base}/onboarding").json()["team"] is False  # a team of one
    state = c.get(f"{base}/onboarding").json()
    assert state["content"] is True and state["asked"] is False


# ---------------------------------------------------------------- invoices


def invoice(c, base, name="Acme", price="100", currency="INR", late=False):
    issued = date.today() - timedelta(days=40 if late else 0)
    d = {"seller": {"name": "Me"}, "customer": {"name": name}, "currency": currency, "issue_date": issued.isoformat(),
         "due_date": (issued + timedelta(days=15)).isoformat(), "items": [{"description": "Work", "quantity": "1", "unit_price": price}], "tax_rate": "18", "tax_label": "GST"}
    r = c.post(base, json=d)
    assert r.status_code == 201, r.text
    return r.json()


def test_invoice_totals_duplicate_and_export():
    c, ws = signup()
    base = f"/api/workspaces/{ws}/invoices"
    assert c.get(f"{base}/summary").json() == []
    a, b, usd = invoice(c, base, late=True), invoice(c, base, price="1000"), invoice(c, base, "=HYPERLINK(1)", "50", "USD")
    invoice(c, base, "Draft Co", "99999")  # drafts and void invoices are not owed
    for i, steps in ((a, ["sent"]), (b, ["sent"]), (usd, ["sent", "paid"])):
        for s in steps:
            assert c.post(f"{base}/{i['id']}/status", json={"status": s}).status_code == 200
    inr, dollars = c.get(f"{base}/summary").json()
    assert ("1,298" in inr["outstanding"], "118" in inr["overdue"], inr["has_overdue"]) == (True, True, True)
    assert "59" in dollars["paid"] and dollars["has_overdue"] is False

    copy = c.post(f"{base}/{a['id']}/duplicate").json()
    assert (copy["status"], copy["total"], copy["issue_date"]) == ("draft", a["total"], date.today().isoformat())
    assert copy["due_date"] == (date.today() + timedelta(days=15)).isoformat() and copy["number"] != a["number"]

    r = c.get(f"{base}/export.csv")
    rows = list(csv.reader(io.StringIO(r.text.lstrip("\ufeff"))))
    assert len(rows) == 6 and rows[3][2] == "'=HYPERLINK(1)" and rows[1][-1] == "118.00"
    stranger, _ = signup("Grace Hopper")
    for path in ("/summary", "/export.csv"):
        assert stranger.get(base + path).status_code == 404
