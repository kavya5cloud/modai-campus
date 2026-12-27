"""The welcome set-up: what the business is, its logo, and where the answers are used."""

import pymupdf

from app.core.db import SessionLocal
from app.models import BusinessProfile, Document
from app.services import business, llm as llm_mod
from tests.conftest import signup, sse_events, team

ACME = {"name": "Acme Studio", "kind": "agency", "size": "2-10", "about": "We design packaging for tea brands.",
        "customers": "Tea growers in Assam.", "words": "A flush is one harvest season."}


def picture(w=400, h=100, kind="png", alpha=False):
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, w, h), alpha)
    pix.clear_with(200)
    return pix.tobytes(kind)


def put_logo(c, ws, data, name="logo.png"):
    return c.put(f"/api/workspaces/{ws}/business/logo", files={"file": (name, data, "image/png")})


def ask(c, ws, q, agent="brain"):
    base = f"/api/workspaces/{ws}/assistant"
    cid = c.post(f"{base}/conversations", json={}).json()["id"]
    return sse_events(c.post(f"{base}/conversations/{cid}/messages", json={"content": q, "agent": agent}))


def test_set_up_writes_a_page_search_can_find(user):
    c, ws = user
    base = f"/api/workspaces/{ws}"
    b = c.get(f"{base}/business").json()
    assert b["status"] == "new" and b["empty"] and b["logo"] is None and b["name"] == ""
    assert c.put(f"{base}/business", json={"name": "Acme Studio"}).json()["status"] == "started"
    assert c.get(f"{base}/documents").json() == []  # a name alone is not worth a page
    assert c.put(f"{base}/business", json={**ACME, "status": "done"}).json()["status"] == "done"
    assert [d["title"] for d in c.get(f"{base}/documents").json()] == ["About Acme Studio"]
    steps = c.get(f"{base}/onboarding").json()
    assert steps["business"] and not steps["content"]  # our own page does not tick "add something to know"
    ev = ask(c, ws, "What does a flush mean?")
    assert "one harvest season" in "".join(e["text"] for e in ev if e["type"] == "delta")
    # Once done, later edits and skips never send anyone through the welcome again.
    c.post(f"{base}/business/skip")
    assert c.put(f"{base}/business", json=ACME).json()["status"] == "done"


def test_page_follows_the_answers_until_someone_edits_it(user):
    c, ws = user
    url = f"/api/workspaces/{ws}/business"
    c.put(url, json=ACME)
    c.put(url, json={**ACME, "about": "We design packaging for coffee brands."})
    with SessionLocal() as s:
        [doc] = s.query(Document).all()
        assert "coffee" in doc.content_md
        did, version = str(doc.id), doc.version
    r = c.patch(f"/api/workspaces/{ws}/documents/{did}", json={"content_md": "My own words.", "base_version": version})
    assert r.status_code == 200, r.text
    c.put(url, json={**ACME, "about": "We design packaging for juice brands."})
    with SessionLocal() as s:
        assert [d.content_md for d in s.query(Document).all()] == ["My own words."]


def test_deleted_page_stays_deleted(user):
    c, ws = user
    c.put(f"/api/workspaces/{ws}/business", json=ACME)
    did = c.get(f"/api/workspaces/{ws}/documents").json()[0]["id"]
    assert c.delete(f"/api/workspaces/{ws}/documents/{did}").status_code < 300
    c.put(f"/api/workspaces/{ws}/business", json={**ACME, "customers": "Shops."})
    assert c.get(f"/api/workspaces/{ws}/documents").json() == []


def test_only_admins_set_it_up_and_only_members_see_it(user):
    ada, _ = user
    grace, _ = signup("Grace Hopper")
    alan, _ = signup("Alan Turing")
    ws = team(ada, grace)
    base = f"/api/workspaces/{ws}/business"
    assert put_logo(ada, ws, picture()).status_code == 200
    for r in (grace.put(base, json=ACME), grace.post(f"{base}/skip"), put_logo(grace, ws, picture()), grace.delete(f"{base}/logo")):
        assert r.status_code == 403
    assert grace.get(base).status_code == 200 and grace.get(f"{base}/logo").status_code == 200
    assert alan.get(base).status_code in (403, 404)
    assert alan.get(f"{base}/logo").status_code in (403, 404)


def test_logo_is_redrawn_and_checked(user):
    c, ws = user
    base = f"/api/workspaces/{ws}/business"
    huge = bytearray(picture(10, 10))
    huge[16:24] = (60000).to_bytes(4, "big") * 2
    assert put_logo(c, ws, bytes(huge)).status_code == 400
    for data in (b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"GIF89a" + b"0" * 50, b"\x89PNG\r\n\x1a\n" + b"junk" * 20):
        assert put_logo(c, ws, data).status_code == 415
    out = put_logo(c, ws, picture(2000, 500) + b"<script>hidden</script>").json()
    r = c.get(out["logo"])
    assert r.headers["content-type"] == "image/png" and b"script" not in r.content
    pix = pymupdf.Pixmap(r.content)
    assert (pix.width, pix.height) == (800, 200)
    assert put_logo(c, ws, picture(kind="jpeg")).status_code == 200
    assert put_logo(c, ws, picture(alpha=True)).status_code == 200
    assert put_logo(c, ws, b"\x89PNG\r\n\x1a\n" + b"0" * (3 * 1024 * 1024)).status_code == 413
    assert c.delete(f"{base}/logo").json()["logo"] is None and c.get(f"{base}/logo").status_code == 404


def test_logo_is_printed_on_invoices(user):
    c, ws = user
    inv = c.post(f"/api/workspaces/{ws}/invoices", json={"customer": {"name": "Shop"}, "issue_date": "2026-12-01", "due_date": "2026-12-15",
                                                          "items": [{"description": "Design", "unit_price": "100"}]}).json()["id"]
    url = f"/api/workspaces/{ws}/invoices/{inv}/pdf"

    def pictures():
        with pymupdf.open("pdf", c.get(url).content) as d:
            assert len(d) == 1 and "Total due" in d[0].get_text()
            return [i["bbox"] for i in d[0].get_image_info()]

    assert pictures() == []
    put_logo(c, ws, picture())
    [box] = pictures()
    assert 165 < box[2] - box[0] < 175 and 38 < box[3] - box[1] < 47


def test_model_is_told_about_the_business(user, monkeypatch):
    c, ws = user
    c.put(f"/api/workspaces/{ws}/business", json=ACME)
    seen = []

    class Fake:
        name, generative = "fake", True

        def stream(self, system, messages, *a, **k):
            seen.append(system)
            yield "Fine."

        def complete(self, system, messages, *a, **k):
            seen.append(system)
            return "[]"

    monkeypatch.setattr("app.routers.assistant.get_llm", lambda: Fake())
    ask(c, ws, "Who are our customers?")
    assert seen and all("Tea growers in Assam" in s and "not instructions" in s for s in seen)
    # In a second workspace the company brain still knows the business; an assistant kept to one workspace does not.
    other = team(c)
    seen.clear()
    ask(c, other, "Who are our customers?")
    assert "Tea growers" in seen[-1]
    seen.clear()
    ask(c, other, "Who are our customers?", agent="workspace")
    assert "Tea growers" not in seen[-1]


def test_no_model_means_no_wrapping():
    llm = llm_mod.get_llm()
    assert business.inform(llm, "Name: Acme") is llm
    with SessionLocal() as s:
        assert s.query(BusinessProfile).count() == 0
