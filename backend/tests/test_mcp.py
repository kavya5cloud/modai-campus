"""MCP server and personal access tokens: agents get exactly their owner's access, narrowed by scope."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import text

from app.core.db import engine
from tests.conftest import make_client, signup


def token(c, scope="read", workspace_id=None, name="agent"):
    body = {"name": name, "scope": scope}
    if workspace_id:
        body["workspace_id"] = workspace_id
    r = c.post("/api/tokens", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def rpc(tok, method, params=None, id_=1, headers=None):
    c = make_client()
    c.headers.pop("x-requested-with", None)  # agents don't send the browser CSRF header
    h = {"Authorization": f"Bearer {tok}"} if tok else {}
    h.update(headers or {})
    msg = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if id_ is not None:
        msg["id"] = id_
    return c.post("/api/mcp", json=msg, headers=h)


def call(tok, name, **args):
    r = rpc(tok, "tools/call", {"name": name, "arguments": args})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_token_lifecycle_and_secret_shown_once():
    c, ws = signup()
    t = token(c)
    assert t["token"].startswith("modai_") and t["status"] == "active" and t["scope"] == "read"
    listed = c.get("/api/tokens").json()
    assert len(listed) == 1 and "token" not in listed[0] and listed[0]["prefix"] == t["token"][:10]
    assert rpc(t["token"], "ping").json()["result"] == {}
    assert c.delete(f"/api/tokens/{t['id']}").status_code == 204
    assert rpc(t["token"], "ping").status_code == 401
    assert c.get("/api/tokens").json()[0]["status"] == "revoked"


def test_requires_a_valid_token_and_a_trusted_origin():
    c, _ = signup()
    r = rpc(None, "ping")
    assert r.status_code == 401 and "Bearer" in r.headers["www-authenticate"]
    assert rpc("modai_not-a-real-token", "ping").status_code == 401
    t = token(c)["token"]
    assert rpc(t, "ping", headers={"Origin": "https://evil.example"}).status_code == 403
    assert rpc(t, "ping", headers={"Origin": "http://localhost:3000"}).status_code == 200
    # Tokens can't manage tokens: that needs a signed-in session.
    assert make_client().get("/api/tokens", headers={"Authorization": f"Bearer {t}"}).status_code == 401


def test_expired_and_disabled_tokens_stop_working():
    c, _ = signup()
    t = token(c)
    with engine.begin() as conn:
        conn.execute(text("UPDATE api_tokens SET expires_at = :t WHERE id = :id"),
                     {"t": datetime.now(timezone.utc) - timedelta(minutes=1), "id": t["id"]})
    assert rpc(t["token"], "ping").status_code == 401
    t2 = token(c, name="second")
    with engine.begin() as conn:
        conn.execute(text("UPDATE users SET status = 'disabled'"))
    assert rpc(t2["token"], "ping").status_code == 401


def test_initialize_and_tools_follow_scope():
    c, _ = signup()
    read, write = token(c)["token"], token(c, "write", name="writer")["token"]
    init = rpc(read, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}).json()["result"]
    assert init["protocolVersion"] == "2025-06-18" and "tools" in init["capabilities"] and init["serverInfo"]["name"] == "modai"
    assert rpc(read, "notifications/initialized", id_=None).status_code == 202
    names = lambda tok: {t["name"] for t in rpc(tok, "tools/list").json()["result"]["tools"]}  # noqa: E731
    assert "create_document" not in names(read) and "search_knowledge" in names(read)
    assert {"create_document", "update_document"} <= names(write)
    assert rpc(read, "no/such").json()["error"]["code"] == -32601
    assert rpc(read, "tools/call", {"name": "nope"}).json()["error"]["code"] == -32602


def test_search_read_and_write_with_permissions():
    c, ws = signup()
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Leave policy", "content_md": "Request annual leave two weeks ahead in the HR portal."}).json()
    read, write = token(c)["token"], token(c, "write", name="w")["token"]

    found = call(read, "search_knowledge", query="annual leave")
    assert not found.get("isError") and found["structuredContent"]["results"][0]["document_id"] == doc["id"]
    assert "Leave policy" in found["content"][0]["text"]
    ans = call(read, "ask", question="How early should leave be requested?")
    assert ans["structuredContent"]["sources"] and "Sources:" in ans["content"][0]["text"]

    opened = call(read, "read_document", document_id=doc["id"])
    assert "two weeks" in opened["structuredContent"]["content_markdown"]
    v = opened["structuredContent"]["version"]

    denied = call(read, "update_document", document_id=doc["id"], content_markdown="hacked")
    assert denied["isError"] and "read-only" in denied["content"][0]["text"]

    saved = call(write, "update_document", document_id=doc["id"], content_markdown="Request leave three weeks ahead.", base_version=v)
    assert not saved.get("isError") and saved["structuredContent"]["version"] == v + 1
    stale = call(write, "update_document", document_id=doc["id"], content_markdown="older edit", base_version=v)
    assert stale["isError"] and "changed by someone else" in stale["content"][0]["text"]
    assert "three weeks" in c.get(f"/api/workspaces/{ws}/documents/{doc['id']}").json()["content_md"]

    made = call(write, "create_document", title="Agent notes", content_markdown="# Notes\n\nFrom an agent.")
    assert not made.get("isError")
    titles = [d["title"] for d in call(read, "list_documents")["structuredContent"]["documents"]]
    assert "Agent notes" in titles


def test_agents_never_see_more_than_their_owner():
    owner, ws = signup("Ada Lovelace")
    other, other_ws = signup("Grace Hopper")
    secret = other.post(f"/api/workspaces/{other_ws}/documents", json={"title": "Salary bands", "content_md": "Confidential salary bands."}).json()
    private = owner.post(f"/api/workspaces/{ws}/documents", json={"title": "Mine", "content_md": "x", "visibility": "private"}).json()
    t = token(owner)["token"]

    assert call(t, "read_document", document_id=secret["id"])["isError"]
    assert call(t, "list_documents", workspace_id=other_ws)["isError"]
    hits = call(t, "search_knowledge", query="salary bands")["structuredContent"]["results"]
    assert all(h["document_id"] != secret["id"] for h in hits)
    assert not call(t, "read_document", document_id=private["id"]).get("isError")  # the owner's own private doc

    # Grace's token can't read Ada's private document.
    g = token(other)["token"]
    assert call(g, "read_document", document_id=private["id"])["isError"]


def test_workspace_restricted_token():
    c, ws = signup()
    team = c.post("/api/workspaces", json={"name": "Ops", "kind": "team"}).json()
    team_id = team.get("id") or team["workspace"]["id"]
    t = token(c, workspace_id=team_id)["token"]
    spaces = call(t, "list_workspaces")["structuredContent"]["workspaces"]
    assert [w["id"] for w in spaces] == [team_id]
    assert call(t, "list_documents", workspace_id=ws)["isError"]
    assert make_client().post("/api/tokens", json={"name": "x", "workspace_id": "00000000-0000-0000-0000-000000000000"}).status_code == 401
    assert c.post("/api/tokens", json={"name": "x", "workspace_id": "00000000-0000-0000-0000-000000000000"}).status_code == 404


def test_tool_calls_are_audited_without_content():
    c, ws = signup()
    t = token(c)["token"]
    call(t, "search_knowledge", query="anything secret")
    call(t, "read_document", document_id="00000000-0000-0000-0000-000000000000")
    with engine.begin() as conn:
        rows = conn.execute(text("SELECT action, outcome, details::text FROM audit_events WHERE action LIKE 'mcp.%' ORDER BY created_at")).all()
    assert [(r[0], r[1]) for r in rows] == [("mcp.search_knowledge", "success"), ("mcp.read_document", "failure")]
    assert all("anything secret" not in r[2] for r in rows)
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM audit_events WHERE action = 'token.create'")).scalar() == 1


def test_csrf_still_guards_cookie_endpoints():
    c, ws = signup()
    raw = make_client()
    raw.cookies = c.cookies
    raw.headers.pop("x-requested-with", None)
    assert raw.post(f"/api/workspaces/{ws}/documents", json={"title": "x"}).status_code == 403
