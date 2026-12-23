"""Campus identity, Knowledge Hub audiences, private files, agents, audit and retention.

The leak tests sign in as each persona and check that nothing outside their authorisation is
reachable through any route: listing, detail, download, search, or the assistant's retrieval.
"""

import time
import types
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.models import AuditEvent
from app.services import oidc, retention
from tests.conftest import OTHER_PASSWORD, TEST_PASSWORD, make_client, signup, sse_events


def me(c) -> dict:
    return c.get("/api/auth/me").json()["user"]


def set_user(admin, c, **changes):
    r = admin.patch(f"/api/admin/users/{me(c)['id']}", json=changes)
    assert r.status_code == 200, r.text


def upload(c, ws, name, data, **form):
    r = c.post(f"/api/workspaces/{ws}/knowledge/sources", files=[("files", (name, data, "text/plain"))], data=form)
    assert r.status_code == 201, r.text
    return r.json()[0]


@pytest.fixture
def campus():
    """IT admin (first account), a CS faculty member, CS and Maths students, a researcher, and a CS course."""
    admin, _ = signup("Ivy Admin", "ivy@campus.edu")
    sci = admin.post("/api/admin/org-units", json={"name": "Faculty of Science", "code": "SCI"}).json()
    cs = admin.post("/api/admin/org-units", json={"name": "Computer Science", "code": "CS", "parent_id": sci["id"]}).json()
    maths = admin.post("/api/admin/org-units", json={"name": "Mathematics", "code": "MATH", "parent_id": sci["id"]}).json()
    prof, _ = signup("Paula Prof", "paula@campus.edu")
    set_user(admin, prof, campus_role="faculty", org_unit_id=cs["id"])
    stu, stu_ws = signup("Sam Student", "sam@campus.edu")
    set_user(admin, stu, org_unit_id=cs["id"])
    other, _ = signup("Mia Maths", "mia@campus.edu")
    set_user(admin, other, org_unit_id=maths["id"])
    res, _ = signup("Rob Research", "rob@campus.edu")
    set_user(admin, res, campus_role="researcher", org_unit_id=cs["id"])
    course = prof.post("/api/workspaces", json={"name": "CS101", "kind": "course"}).json()
    assert course["kind"] == "course" and course["org_unit_id"] == cs["id"]
    return types.SimpleNamespace(admin=admin, prof=prof, stu=stu, stu_ws=stu_ws, other=other, res=res,
                                 course=course["id"], sci=sci, cs=cs, maths=maths)


def published_collection(k, audience):
    col = k.prof.post(f"/api/workspaces/{k.course}/knowledge/collections", json={"name": "Syllabus"}).json()
    public = upload(k.prof, k.course, "syllabus.txt", b"The CS101 final exam is worth forty percent of the grade.", collection_id=col["id"])
    secret = upload(k.prof, k.course, "answers.txt", b"Final exam answer key: the answer to question one is quicksort.",
                    collection_id=col["id"], visibility="private")
    r = k.prof.put(f"/api/workspaces/{k.course}/knowledge/collections/{col['id']}/publish", json=audience)
    assert r.status_code == 200, r.text
    assert r.json()["published"] is True
    return col, public, secret


# ---------------------------------------------------------------- identity and policy


def test_first_account_runs_the_installation_and_policy_applies():
    admin, _ = signup("Ivy Admin", "ivy@campus.edu")
    assert me(admin)["admin_role"] == "it_admin"
    r = admin.patch("/api/admin/settings", json={"changes": {"registration_mode": "domains", "allowed_email_domains": ["campus.edu"]}})
    assert r.status_code == 200, r.text
    c = make_client()
    assert c.post("/api/auth/register", json={"email": "x@gmail.com", "name": "X", "password": TEST_PASSWORD}).status_code == 403
    ok = c.post("/api/auth/register", json={"email": "y@cs.campus.edu", "name": "Y", "password": TEST_PASSWORD})
    assert ok.status_code == 201 and ok.json()["user"]["campus_role"] == "student" and ok.json()["user"]["admin_role"] == "none"
    admin.patch("/api/admin/settings", json={"changes": {"registration_mode": "closed"}})
    assert make_client().post("/api/auth/register", json={"email": "z@campus.edu", "name": "Z", "password": TEST_PASSWORD}).status_code == 403
    # Denials are audited (who tried, never the password).
    events = admin.get("/api/admin/audit", params={"action": "auth.register", "outcome": "denied"}).json()
    assert len(events["items"]) == 2


def test_admin_console_requires_admin_and_grants_no_content(campus):
    k = campus
    assert k.stu.get("/api/admin/users").status_code == 403
    assert k.stu.get("/api/admin/audit").status_code == 403
    users = k.admin.get("/api/admin/users").json()
    assert users["total"] == 5
    # Running the platform is not a key to its content.
    assert k.admin.get(f"/api/workspaces/{k.course}").status_code == 404
    assert k.admin.get(f"/api/workspaces/{k.course}/knowledge/sources").status_code == 404
    # Admins can't lock themselves out.
    assert k.admin.patch(f"/api/admin/users/{me(k.admin)['id']}", json={"status": "disabled"}).status_code == 400


def test_disabling_a_user_signs_them_out_everywhere(campus):
    k = campus
    assert k.stu.get("/api/auth/me").status_code == 200
    set_user(k.admin, k.stu, status="disabled")
    assert k.stu.get("/api/auth/me").status_code == 401
    r = make_client().post("/api/auth/login", json={"email": "sam@campus.edu", "password": TEST_PASSWORD})
    assert r.status_code == 403


def test_org_unit_cycles_rejected(campus):
    k = campus
    r = k.admin.patch(f"/api/admin/org-units/{k.sci['id']}", json={"name": "Science", "code": "SCI", "parent_id": k.cs["id"]})
    assert r.status_code == 400


def test_workspace_kinds_are_role_gated(campus):
    k = campus
    assert k.stu.post("/api/workspaces", json={"name": "Mine", "kind": "course"}).status_code == 403
    assert k.stu.post("/api/workspaces", json={"name": "Thesis", "kind": "research"}).status_code == 201
    assert k.prof.post("/api/workspaces", json={"name": "Dept", "kind": "department"}).status_code == 403


def test_bulk_enrolment_reports_unknown_addresses(campus):
    k = campus
    r = k.prof.post(f"/api/workspaces/{k.course}/members/bulk",
                    json={"emails": ["sam@campus.edu", "MIA@campus.edu", "nobody@campus.edu", "sam@campus.edu"], "role": "viewer"})
    assert r.status_code == 200, r.text
    assert sorted(r.json()["added"]) == ["mia@campus.edu", "sam@campus.edu"] and r.json()["unknown"] == ["nobody@campus.edu"]
    again = k.prof.post(f"/api/workspaces/{k.course}/members/bulk", json={"emails": ["sam@campus.edu"]}).json()
    assert again["already_members"] == ["sam@campus.edu"]


# ---------------------------------------------------------------- Knowledge Hub


def test_hub_audience_by_role_and_department(campus):
    k = campus
    col, public, secret = published_collection(k, {"roles": ["student"], "org_units": [k.sci["id"]]})

    # A CS student is in the Faculty of Science (department lineage) and a student: visible.
    cards = k.stu.get("/api/hub/collections").json()
    assert [c["id"] for c in cards] == [col["id"]] and cards[0]["source_count"] == 1
    detail = k.stu.get(f"/api/hub/collections/{col['id']}").json()
    assert [s["id"] for s in detail["sources"]] == [public["id"]]
    assert k.stu.get(f"/api/hub/sources/{public['id']}/download").content.startswith(b"The CS101")

    # The private answer key never leaks: not listed, not readable, not downloadable, not searchable.
    assert k.stu.get(f"/api/hub/sources/{secret['id']}").status_code == 404
    assert k.stu.get(f"/api/hub/sources/{secret['id']}/download").status_code == 404
    hits = k.stu.get("/api/hub/search", params={"q": "final exam answer key quicksort"}).json()
    assert hits and all(h["source_id"] != secret["id"] for h in hits)

    # Maths is also in Science, so Mia sees it; the researcher is not a student, so they don't.
    assert len(k.other.get("/api/hub/collections").json()) == 1
    assert k.res.get("/api/hub/collections").json() == []
    assert k.res.get(f"/api/hub/collections/{col['id']}").status_code == 404
    assert k.res.get(f"/api/hub/sources/{public['id']}/download").status_code == 404
    assert k.res.get("/api/hub/search", params={"q": "final exam"}).json() == []

    # Narrow to CS only: Maths loses access.
    k.prof.put(f"/api/workspaces/{k.course}/knowledge/collections/{col['id']}/publish", json={"roles": [], "org_units": [k.cs["id"]]})
    assert k.other.get("/api/hub/collections").json() == []
    assert len(k.res.get("/api/hub/collections").json()) == 1  # roles cleared: any CS member

    # Unpublish: gone for everyone.
    k.prof.delete(f"/api/workspaces/{k.course}/knowledge/collections/{col['id']}/publish")
    assert k.stu.get("/api/hub/collections").json() == []
    assert k.stu.get(f"/api/hub/sources/{public['id']}").status_code == 404

    actions = [e["action"] for e in k.admin.get("/api/admin/audit").json()["items"]]
    assert {"hub.publish", "hub.retarget", "hub.unpublish", "hub.download"} <= set(actions)


def test_assistant_uses_the_hub_only_where_allowed(campus):
    k = campus
    published_collection(k, {"roles": [], "org_units": []})  # whole campus

    def ask(c, ws, agent, q="When is the CS101 final exam and how much is it worth?"):
        conv = c.post(f"/api/workspaces/{ws}/assistant/conversations", json={}).json()["id"]
        r = c.post(f"/api/workspaces/{ws}/assistant/conversations/{conv}/messages", json={"content": q, "agent": agent})
        assert r.status_code == 200, r.text
        return next(e for e in sse_events(r) if e["type"] == "sources")["citations"]

    # From their own personal workspace a student's workspace assistant and the campus guide both find the syllabus.
    cites = ask(k.stu, k.stu_ws, "workspace")
    assert any(c["hub"] and c["title"] == "syllabus" for c in cites)
    assert all(c["title"] != "answers" for c in cites)
    assert any(c["title"] == "syllabus" for c in ask(k.stu, k.stu_ws, "campus_guide"))
    # The research assistant stays inside the workspace.
    assert ask(k.stu, k.stu_ws, "research") == []
    # Students don't get the operations assistant.
    agents = [a["key"] for a in k.stu.get(f"/api/workspaces/{k.stu_ws}/assistant/agents").json()]
    assert "operations" not in agents and "campus_guide" in agents
    conv = k.stu.post(f"/api/workspaces/{k.stu_ws}/assistant/conversations", json={}).json()["id"]
    r = k.stu.post(f"/api/workspaces/{k.stu_ws}/assistant/conversations/{conv}/messages", json={"content": "status?", "agent": "operations"})
    assert r.status_code == 404
    # AI queries are audited without their text.
    q = [e for e in k.admin.get("/api/admin/audit", params={"action": "ai.query"}).json()["items"]]
    assert q and all("When is" not in str(e["details"]) for e in q)


def test_only_faculty_and_staff_publish(campus):
    k = campus
    team = k.stu.post("/api/workspaces", json={"name": "Group project"}).json()["id"]
    col = k.stu.post(f"/api/workspaces/{team}/knowledge/collections", json={"name": "Notes"}).json()
    r = k.stu.put(f"/api/workspaces/{team}/knowledge/collections/{col['id']}/publish", json={})
    assert r.status_code == 403
    # Not from personal workspaces either, whoever you are.
    pws = k.prof.get("/api/auth/me").json()["workspaces"][0]["id"]
    pcol = k.prof.post(f"/api/workspaces/{pws}/knowledge/collections", json={"name": "Mine"}).json()
    assert k.prof.put(f"/api/workspaces/{pws}/knowledge/collections/{pcol['id']}/publish", json={}).status_code == 400
    # Unknown audience entries are rejected.
    ccol = k.prof.post(f"/api/workspaces/{k.course}/knowledge/collections", json={"name": "X"}).json()
    bad = k.prof.put(f"/api/workspaces/{k.course}/knowledge/collections/{ccol['id']}/publish", json={"roles": ["wizard"]})
    assert bad.status_code == 400
    bad = k.prof.put(f"/api/workspaces/{k.course}/knowledge/collections/{ccol['id']}/publish", json={"org_units": [str(uuid.uuid4())]})
    assert bad.status_code == 400


# ---------------------------------------------------------------- private files inside a workspace


def test_private_files_are_invisible_to_other_members_including_admins(campus):
    k = campus
    k.prof.post(f"/api/workspaces/{k.course}/members/bulk", json={"emails": ["sam@campus.edu"], "role": "admin"})
    secret = upload(k.prof, k.course, "grades.txt", b"Confidential grade moderation notes for borderline students.", visibility="private")
    shared = upload(k.prof, k.course, "welcome.txt", b"Welcome to the course, read the moderation policy.")
    ws = k.course
    listed = [s["id"] for s in k.stu.get(f"/api/workspaces/{ws}/knowledge/sources").json()]
    assert shared["id"] in listed and secret["id"] not in listed
    for path in ("", "/download"):
        assert k.stu.get(f"/api/workspaces/{ws}/knowledge/sources/{secret['id']}{path}").status_code == 404
    assert k.stu.patch(f"/api/workspaces/{ws}/knowledge/sources/{secret['id']}", json={"visibility": "workspace"}).status_code == 404
    assert k.stu.delete(f"/api/workspaces/{ws}/knowledge/sources/{secret['id']}").status_code == 404
    found = k.stu.get(f"/api/workspaces/{ws}/search", params={"q": "grade moderation borderline"}).json()
    assert all(p["source_id"] != secret["id"] for p in found["passages"]) and all(f["id"] != secret["id"] for f in found["files"])
    sem = k.stu.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "confidential grade moderation"}).json()
    assert all(h["source_id"] != secret["id"] for h in sem)
    # The owner still sees and can share it.
    assert k.prof.get(f"/api/workspaces/{ws}/knowledge/sources/{secret['id']}").status_code == 200
    k.prof.patch(f"/api/workspaces/{ws}/knowledge/sources/{secret['id']}", json={"visibility": "workspace"})
    assert k.stu.get(f"/api/workspaces/{ws}/knowledge/sources/{secret['id']}").status_code == 200


def test_research_workspaces_default_to_private_files(campus):
    k = campus
    ws = k.res.post("/api/workspaces", json={"name": "Lab", "kind": "research"}).json()["id"]
    s = upload(k.res, ws, "draft.txt", b"Unpublished results")
    assert s["visibility"] == "private"
    s2 = upload(k.res, ws, "protocol.txt", b"Shared protocol", visibility="workspace")
    assert s2["visibility"] == "workspace"


# ---------------------------------------------------------------- audit integrity and retention


def test_audit_log_is_append_only():
    signup("Ivy Admin", "ivy@campus.edu")
    with pytest.raises(Exception, match="append-only"):
        with engine.begin() as conn:
            conn.execute(text("UPDATE audit_events SET action = 'tampered'"))
    with pytest.raises(Exception, match="only be removed by the retention job"):
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM audit_events"))


def test_retention_applies_policies_and_is_itself_audited(campus):
    k = campus
    k.admin.patch("/api/admin/settings", json={"changes": {"retention_audit_days": 30, "retention_conversations_days": 7}})
    conv = k.stu.post(f"/api/workspaces/{k.stu_ws}/assistant/conversations", json={}).json()["id"]
    with engine.begin() as conn:
        conn.execute(text("SET LOCAL modai.retention = 'on'"))  # only to backdate rows for the test
        conn.execute(text("ALTER TABLE audit_events DISABLE TRIGGER USER"))
        conn.execute(text("UPDATE audit_events SET created_at = now() - interval '40 days' WHERE action = 'auth.register'"))
        conn.execute(text("ALTER TABLE audit_events ENABLE TRIGGER USER"))
        conn.execute(text("UPDATE conversations SET updated_at = now() - interval '8 days' WHERE id = :id"), {"id": conv})
    removed = retention.run_once()
    assert removed["audit_events"] == 5 and removed["conversations"] == 1
    with SessionLocal() as s:
        last = s.query(AuditEvent).filter(AuditEvent.action == "retention.run").one()
        assert last.details["audit_events"] == 5


# ---------------------------------------------------------------- campus SSO (OIDC) against a fake identity provider


@pytest.fixture
def idp(monkeypatch):
    s = get_settings()
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    issuer = "https://sso.campus.edu/realms/campus"
    for attr, value in {
        "oidc_issuer": issuer, "oidc_client_id": "modai", "oidc_client_secret": "s3cret", "public_url": "https://modai.campus.edu",
        "oidc_role_map": {"staff-academic": "faculty", "students": "student"}, "oidc_admin_groups": ["it-ops"],
        "oidc_org_unit_claim": "department",
    }.items():
        monkeypatch.setattr(s, attr, value)
    meta = {"authorization_endpoint": f"{issuer}/auth", "token_endpoint": f"{issuer}/token", "jwks_uri": f"{issuer}/certs"}
    monkeypatch.setattr(oidc, "discovery", lambda: meta)
    monkeypatch.setattr(oidc, "_jwks_client", lambda: types.SimpleNamespace(
        get_signing_key_from_jwt=lambda token: types.SimpleNamespace(key=key.public_key())))
    state = {"claims": {}}

    def token_endpoint(url, data=None, auth=None, timeout=None):
        assert url == meta["token_endpoint"] and auth == ("modai", "s3cret") and data["code_verifier"]
        now = int(time.time())
        claims = {"iss": issuer, "aud": "modai", "iat": now, "exp": now + 300, "nonce": state["nonce"], **state["claims"]}
        return types.SimpleNamespace(status_code=200, json=lambda: {"id_token": jwt.encode(claims, key, algorithm="RS256")})

    monkeypatch.setattr(oidc.httpx, "post", token_endpoint)
    return state


def sso_login(c, idp, claims, next_path="/hub"):
    r = c.get("/api/auth/oidc/start", params={"next": next_path}, follow_redirects=False)
    assert r.status_code == 302, r.text
    q = parse_qs(urlparse(r.headers["location"]).query)
    assert q["code_challenge_method"] == ["S256"] and q["redirect_uri"] == ["https://modai.campus.edu/api/auth/oidc/callback"]
    idp["nonce"], idp["claims"] = q["nonce"][0], claims
    return c.get("/api/auth/oidc/callback", params={"code": "abc", "state": q["state"][0]}, follow_redirects=False)


def test_sso_creates_and_maps_campus_accounts(idp):
    admin, _ = signup("Ivy Admin", "ivy@campus.edu")
    admin.post("/api/admin/org-units", json={"name": "Computer Science", "code": "CS"})
    assert make_client().get("/api/auth/providers").json()["sso"]["url"] == "/api/auth/oidc/start"

    c = make_client()
    r = sso_login(c, idp, {"sub": "u-1", "email": "Paula@Campus.edu", "email_verified": True, "name": "Paula Prof",
                          "groups": ["/staff/staff-academic", "it-ops"], "department": "CS"})
    assert r.status_code == 302 and r.headers["location"] == "/hub"
    u = c.get("/api/auth/me").json()["user"]
    assert (u["email"], u["campus_role"], u["admin_role"], u["auth_provider"]) == ("paula@campus.edu", "faculty", "it_admin", "oidc")

    # Same person again: same account, role follows the IdP.
    c2 = make_client()
    sso_login(c2, idp, {"sub": "u-1", "email": "paula@campus.edu", "name": "Paula Prof", "groups": ["students"]})
    assert c2.get("/api/auth/me").json()["user"]["id"] == u["id"]
    assert c2.get("/api/auth/me").json()["user"]["campus_role"] == "student"
    # SSO-only accounts have no password to change.
    assert c2.post("/api/auth/me/password", json={"current_password": TEST_PASSWORD, "new_password": OTHER_PASSWORD}).status_code in (400, 403, 404, 405)


def test_sso_rejects_tampering_and_unverified_email(idp):
    signup("Ivy Admin", "ivy@campus.edu")
    c = make_client()
    r = c.get("/api/auth/oidc/start", follow_redirects=False)
    q = parse_qs(urlparse(r.headers["location"]).query)
    bad = c.get("/api/auth/oidc/callback", params={"code": "abc", "state": "forged"}, follow_redirects=False)
    assert bad.headers["location"] == "/login?error=sso_failed"
    idp["nonce"], idp["claims"] = "wrong-nonce", {"sub": "u-2", "email": "x@campus.edu"}
    c.cookies.set(oidc.STATE_COOKIE, r.cookies.get(oidc.STATE_COOKIE) or "", path="/api/auth/oidc")
    bad = c.get("/api/auth/oidc/callback", params={"code": "abc", "state": q["state"][0]}, follow_redirects=False)
    assert bad.headers["location"] == "/login?error=sso_failed"
    r = sso_login(make_client(), idp, {"sub": "u-3", "email": "y@campus.edu", "email_verified": False})
    assert r.headers["location"] == "/login?error=sso_failed"
    assert make_client().get("/api/auth/me").status_code == 401


def test_engineer_contact_is_public_and_checked():
    admin, _ = signup()
    assert make_client().get("/api/auth/providers").json()["engineer_contact"].startswith("https://calendly.com/")
    for bad in ("javascript:alert(1)", "http://example.com", "not an address", "a@b.com?bcc=x@y.com", "https://user@evil.example"):
        assert admin.patch("/api/admin/settings", json={"changes": {"engineer_contact": bad}}).status_code == 400, bad
    for good in ("help@example.com", "+91 98765 43210", "https://wa.me/919876543210", "https://cal.example.com/team/intro?x=1", ""):
        assert admin.patch("/api/admin/settings", json={"changes": {"engineer_contact": f" {good} "}}).status_code == 200, good
        assert make_client().get("/api/auth/providers").json()["engineer_contact"] == good
    member, _ = signup("Mia Member")
    assert member.patch("/api/admin/settings", json={"changes": {"engineer_contact": "x@example.com"}}).status_code == 403
