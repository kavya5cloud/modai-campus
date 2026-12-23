from tests.conftest import OTHER_PASSWORD, TEST_PASSWORD, make_client, signup, team


def test_register_login_logout_flow():
    c, ws = signup()
    me = c.get("/api/auth/me").json()
    assert me["user"]["email"] == "ada@example.com"
    assert me["workspaces"][0]["kind"] == "personal" and me["workspaces"][0]["role"] == "owner"

    assert c.post("/api/auth/logout").status_code == 204
    assert c.get("/api/auth/me").status_code == 401

    c2 = make_client()
    assert c2.post("/api/auth/login", json={"email": "ada@example.com", "password": OTHER_PASSWORD}).status_code == 401
    assert c2.post("/api/auth/login", json={"email": "ADA@example.com", "password": TEST_PASSWORD}).status_code == 200
    assert c2.get("/api/auth/me").status_code == 200


def test_duplicate_email_and_weak_password_rejected():
    signup()
    c = make_client()
    assert c.post("/api/auth/register", json={"email": "ada@example.com", "name": "X", "password": OTHER_PASSWORD}).status_code == 409
    assert c.post("/api/auth/register", json={"email": "b@example.com", "name": "X", "password": OTHER_PASSWORD[:5]}).status_code == 422


def test_login_rate_limited():
    signup()
    c = make_client()
    codes = [c.post("/api/auth/login", json={"email": "ada@example.com", "password": OTHER_PASSWORD}).status_code for _ in range(12)]
    assert 429 in codes


def test_csrf_header_required_for_mutations(user):
    c, ws = user
    del c.headers["x-requested-with"]
    r = c.post(f"/api/workspaces/{ws}/documents", json={"title": "x"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf"


def test_workspace_isolation():
    a, ws_a = signup("Ada Lovelace")
    b, ws_b = signup("Bob Builder")
    doc = a.post(f"/api/workspaces/{ws_a}/documents", json={"title": "Secret plan", "content_md": "launch codes"}).json()
    # Bob cannot see Ada's workspace, document, or search results.
    assert b.get(f"/api/workspaces/{ws_a}").status_code == 404
    assert b.get(f"/api/workspaces/{ws_a}/documents/{doc['id']}").status_code == 404
    assert b.get(f"/api/workspaces/{ws_b}/documents/{doc['id']}").status_code == 404
    assert b.get(f"/api/workspaces/{ws_b}/search", params={"q": "launch codes"}).json()["passages"] == []


def test_roles_and_members():
    owner, _ = signup("Olive Owner")
    viewer, _ = signup("Vera Viewer")
    ws = team(owner, viewer, roles=["viewer"])
    # Viewer can read but not write.
    assert viewer.get(f"/api/workspaces/{ws}/documents").status_code == 200
    assert viewer.post(f"/api/workspaces/{ws}/documents", json={"title": "x"}).status_code == 403
    assert viewer.post(f"/api/workspaces/{ws}/projects", json={"name": "p"}).status_code == 403
    members = owner.get(f"/api/workspaces/{ws}/members").json()
    assert {m["role"] for m in members} == {"owner", "viewer"}
    owner_member = next(m for m in members if m["role"] == "owner")
    # The last owner can't be demoted.
    assert owner.patch(f"/api/workspaces/{ws}/members/{owner_member['id']}", json={"role": "editor"}).status_code == 400
    # Personal workspaces can't take members.
    personal = owner.get("/api/auth/me").json()["workspaces"][0]["id"]
    assert owner.post(f"/api/workspaces/{personal}/members", json={"email": "vera@example.com"}).status_code == 400


def test_projects_and_activity(user):
    c, ws = user
    p = c.post(f"/api/workspaces/{ws}/projects", json={"name": "Launch", "description": "Q3 launch"}).json()
    c.post(f"/api/workspaces/{ws}/documents", json={"title": "Plan", "project_id": p["id"]})
    projects = c.get(f"/api/workspaces/{ws}/projects").json()
    assert projects[0]["document_count"] == 1
    feed = c.get(f"/api/workspaces/{ws}/activity").json()
    assert any("Plan" in a["summary"] for a in feed)
