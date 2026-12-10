"""Operations: metrics, content-based upload checks, vector index sync, model administration guards."""

import io
import zipfile

import pytest
from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.errors import AppError
from app.services import filecheck, index_sync
from tests.conftest import make_client, signup


def test_metrics_endpoint_uses_route_templates():
    c, ws = signup()
    c.get(f"/api/workspaces/{ws}")
    body = make_client().get("/metrics").text
    assert "modai_http_requests_total" in body
    assert 'route="/api/workspaces/{workspace_id}"' in body and ws not in body


def _docx(extra: dict[str, bytes] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", "<w:document/>")
        for k, v in (extra or {}).items():
            z.writestr(k, v)
    return buf.getvalue()


@pytest.mark.parametrize(("name", "ext", "data", "ok"), [
    ("a.pdf", ".pdf", b"%PDF-1.7\n...", True),
    ("a.pdf", ".pdf", b"<html>", False),
    ("a.docx", ".docx", _docx(), True),
    ("a.docx", ".docx", _docx({"word/vbaProject.bin": b"macro"}), False),
    ("a.docx", ".docx", b"PK\x03\x04broken", False),
    ("a.txt", ".txt", "naïve café".encode(), True),
    ("a.txt", ".txt", b"\x7fELF\x02\x01", False),
    ("a.csv", ".csv", b"a,b\x00c", False),
])
def test_filecheck(name, ext, data, ok):
    if ok:
        filecheck.validate(name, ext, data)
    else:
        with pytest.raises(AppError):
            filecheck.validate(name, ext, data)


def test_virus_scanner_outage_refuses_upload(monkeypatch):
    monkeypatch.setattr(get_settings(), "clamav_host", "127.0.0.1")
    monkeypatch.setattr(get_settings(), "clamav_port", 9)  # nothing listens here
    with pytest.raises(AppError) as e:
        filecheck.validate("a.txt", ".txt", b"hello")
    assert e.value.status_code == 503


def test_index_sync_records_then_reindexes_on_model_change(monkeypatch):
    c, ws = signup()
    c.post(f"/api/workspaces/{ws}/documents", json={"title": "Doc", "content_md": "hello world"})
    assert index_sync.ensure_index() == "reindex"  # existing vectors, no recorded signature: rebuild once
    assert index_sync.ensure_index() == "unchanged"
    calls = []
    monkeypatch.setattr("app.services.tasks.enqueue", lambda path, *a, **k: calls.append((path, a)))
    monkeypatch.setattr(get_settings(), "embedding_model", "granite-embedding:30m")
    monkeypatch.setattr(get_settings(), "embedding_provider", "openai_compatible")
    assert index_sync.ensure_index() == "reindex"
    assert calls == [("app.services.ingestion.reindex_workspace", (ws,))]
    with SessionLocal() as s:
        assert s.scalar(text("SELECT atttypmod FROM pg_attribute WHERE attrelid='chunks'::regclass AND attname='embedding'")) == 384


def test_model_admin_validates_names_and_needs_admin():
    admin, _ = signup("Ivy Admin", "ivy@campus.edu")
    other, _ = signup("Sam Student", "sam@campus.edu")
    assert other.get("/api/admin/models").status_code == 403
    assert admin.post("/api/admin/models/pull", json={"name": "rm -rf /"}).status_code == 400
    m = admin.get("/api/admin/models").json()
    assert m["reachable"] is False and any(x["name"] == "granite3.3:2b" for x in m["catalogue"])
