"""Trusted knowledge: owners, verification, review periods, the review queue, and ranking."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import text

from app.core.db import engine
from tests.conftest import make_client, signup


def new_doc(c, ws, title, body, **kw):
    r = c.post(f"/api/workspaces/{ws}/documents", json={"title": title, "content_md": body, **kw})
    assert r.status_code == 201, r.text
    return r.json()


def get_doc(c, ws, doc_id):
    return c.get(f"/api/workspaces/{ws}/documents/{doc_id}").json()


def test_lifecycle_unverified_verified_changed_due():
    c, ws = signup()
    d = new_doc(c, ws, "Expense policy", "Claims within 30 days.")
    me = c.get("/api/auth/me").json()["user"]["id"]
    assert d["trust"]["status"] == "unverified" and d["trust"]["owner_id"] == me

    v = c.post(f"/api/workspaces/{ws}/documents/{d['id']}/verify").json()
    assert v["trust"]["status"] == "verified" and v["trust"]["verified_by"] == me and v["trust"]["verified_version"] == d["version"]

    c.patch(f"/api/workspaces/{ws}/documents/{d['id']}", json={"content_md": "Claims within 60 days.", "base_version": d["version"]})
    assert get_doc(c, ws, d["id"])["trust"]["status"] == "changed"
    assert c.post(f"/api/workspaces/{ws}/documents/{d['id']}/verify").json()["trust"]["status"] == "verified"

    t = c.put(f"/api/workspaces/{ws}/documents/{d['id']}/trust", json={"review_interval_days": 30}).json()["trust"]
    assert t["review_interval_days"] == 30 and t["review_due_at"]
    with engine.begin() as conn:
        conn.execute(text("UPDATE documents SET verified_at = :t WHERE id = :id"),
                     {"t": datetime.now(timezone.utc) - timedelta(days=31), "id": d["id"]})
    assert get_doc(c, ws, d["id"])["trust"]["status"] == "review_due"

    assert c.delete(f"/api/workspaces/{ws}/documents/{d['id']}/verify").json()["trust"]["status"] == "unverified"
    assert c.put(f"/api/workspaces/{ws}/documents/{d['id']}/trust", json={"review_interval_days": 3}).status_code == 422


def test_review_queue_and_health():
    c, ws = signup()
    ok = new_doc(c, ws, "Fresh", "a")
    old = new_doc(c, ws, "Old", "b")
    edited = new_doc(c, ws, "Edited", "c")
    new_doc(c, ws, "Never checked", "d")
    for d in (ok, old, edited):
        c.post(f"/api/workspaces/{ws}/documents/{d['id']}/verify")
    c.put(f"/api/workspaces/{ws}/documents/{old['id']}/trust", json={"review_interval_days": 7})
    with engine.begin() as conn:
        conn.execute(text("UPDATE documents SET verified_at = :t WHERE id = :id"),
                     {"t": datetime.now(timezone.utc) - timedelta(days=8), "id": old["id"]})
    c.patch(f"/api/workspaces/{ws}/documents/{edited['id']}", json={"content_md": "c2", "base_version": edited["version"]})

    q = c.get(f"/api/workspaces/{ws}/review-queue").json()
    assert q["counts"] == {"unverified": 1, "review_due": 1, "changed": 1, "verified": 1}
    assert [i["title"] for i in q["items"]] == ["Old", "Edited"]  # overdue first
    assert q["verified_share"] == 0.25
    assert c.get(f"/api/workspaces/{ws}/review-queue?mine=true").json()["total"] == 4


def test_who_may_verify_and_assign():
    owner, ws = signup("Ada Lovelace")
    team = owner.post("/api/workspaces", json={"name": "Ops", "kind": "team"}).json()
    tid = team.get("id") or team["workspace"]["id"]
    viewer, _ = signup("Grace Hopper")
    gid = viewer.get("/api/auth/me").json()["user"]["id"]
    r = owner.post(f"/api/workspaces/{tid}/members", json={"email": "grace@example.com", "role": "viewer"})
    assert r.status_code in (200, 201), r.text
    d = new_doc(owner, tid, "Runbook", "Restart the service.")

    # A viewer can't verify or reassign...
    assert viewer.post(f"/api/workspaces/{tid}/documents/{d['id']}/verify").status_code == 403
    assert viewer.put(f"/api/workspaces/{tid}/documents/{d['id']}/trust", json={"owner_id": gid}).status_code in (403, 404)
    # ...until they own the page.
    assert owner.put(f"/api/workspaces/{tid}/documents/{d['id']}/trust", json={"owner_id": gid}).json()["trust"]["owner_id"] == gid
    assert viewer.post(f"/api/workspaces/{tid}/documents/{d['id']}/verify").status_code == 200
    # Owners must be workspace members.
    stranger, _ = signup("Alan Turing")
    sid = stranger.get("/api/auth/me").json()["user"]["id"]
    assert owner.put(f"/api/workspaces/{tid}/documents/{d['id']}/trust", json={"owner_id": sid}).status_code == 404
    with engine.begin() as conn:
        actions = [r[0] for r in conn.execute(text("SELECT action FROM audit_events WHERE action LIKE 'document.%' ORDER BY created_at"))]
    assert actions == ["document.trust", "document.verify"]


def test_verified_pages_rank_higher_and_are_marked():
    c, ws = signup()
    a = new_doc(c, ws, "Holiday rules A", "Staff get 25 days of annual leave each year.")
    b = new_doc(c, ws, "Holiday rules B", "Staff get 25 days of annual leave each year.")
    c.post(f"/api/workspaces/{ws}/documents/{b['id']}/verify")
    r = c.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "annual leave days"})
    assert r.status_code == 200, r.text
    body = r.json()
    hits = body["results"] if isinstance(body, dict) and "results" in body else body
    docs = [h.get("document_id") for h in hits if isinstance(h, dict) and h.get("document_id")]
    assert docs.index(b["id"]) < docs.index(a["id"])
    marked = [h for h in hits if isinstance(h, dict) and h.get("document_id") == b["id"]]
    assert marked[0].get("trust") == "verified"


def test_agents_see_trust_status():
    c, ws = signup()
    d = new_doc(c, ws, "Security baseline", "Laptops use full-disk encryption.")
    c.post(f"/api/workspaces/{ws}/documents/{d['id']}/verify")
    tok = c.post("/api/tokens", json={"name": "agent"}).json()["token"]
    agent = make_client()
    agent.headers.pop("x-requested-with", None)
    r = agent.post("/api/mcp", headers={"Authorization": f"Bearer {tok}"},
                   json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "search_knowledge", "arguments": {"query": "disk encryption"}}})
    res = r.json()["result"]
    assert res["structuredContent"]["results"][0]["trust"] == "verified" and "(verified)" in res["content"][0]["text"]
