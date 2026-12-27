"""The company brain across workspaces, and email through a real (local) SMTP conversation."""

import email
import email.policy
import socketserver
import threading
from datetime import date, timedelta

import pytest

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.models import AuditEvent, PlatformSetting
from app.services import brain, llm as llm_mod, mailer
from tests.conftest import signup, sse_events, team


def page(c, ws, title, text, **kw):
    r = c.post(f"/api/workspaces/{ws}/documents", json={"title": title, "content_md": text, **kw})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def ask(c, ws, text, agent="brain", **kw):
    base = f"/api/workspaces/{ws}/assistant"
    cid = c.post(f"{base}/conversations", json={}).json()["id"]
    ev = sse_events(c.post(f"{base}/conversations/{cid}/messages", json={"content": text, "agent": agent, **kw}))
    assert ev[-1]["type"] == "done"
    return ev


def cites(ev):
    return [x for x in ev if x["type"] == "sources"][-1]["citations"]


def text(ev):
    return "".join(x["text"] for x in ev if x["type"] == "delta")


def steps(ev):
    return {x["id"]: x for x in ev if x["type"] == "step"}


# ---------------------------------------------------------------- brain


def test_split():
    assert brain.split("What is our refund policy?") == ["What is our refund policy?"]
    assert brain.split("Who approves the website design and what is the travel budget?") == ["Who approves the website design", "what is the travel budget"]
    assert len(brain.split("When is the launch and which class is the train and who owes us?")) == 3
    assert len(brain.split("What are the terms and conditions?")) == 1
    assert len(brain.split("alpha beta; gamma delta; one page two; red green blue; more words here; again words here")) <= brain.MAX_PARTS


def test_phrases_are_read_leniently():
    assert brain._phrases('Sure: ["a b", 3, " c "] ok', 4) == ["a b", "c"]
    assert brain._phrases("[]", 2) == [] and brain._phrases("no list", 2) is None and brain._phrases("[a, b]", 2) is None


def test_reads_every_workspace_you_are_in_and_nothing_else():
    ada, home = signup()
    grace, grace_home = signup("Grace Hopper")
    shared = team(ada, grace)
    page(ada, home, "Travel rules", "Train travel is booked in second class by everyone.")
    page(ada, shared, "Website brief", "Sam approves the website design before launch.")
    page(ada, shared, "Private plan", "The website design secret codeword is marmalade.", visibility="private")
    page(grace, grace_home, "Grace diary", "My own website design approval thoughts about train travel.")

    ev = ask(ada, home, "Who approves the website design and which class is train travel booked in?")
    found = {c["title"]: c for c in cites(ev)}
    assert {"Travel rules", "Website brief", "Private plan"} <= set(found) and "Grace diary" not in found
    assert found["Website brief"]["workspace"] == "Team" and found["Website brief"]["workspace_id"] == shared
    assert found["Travel rules"]["workspace"] is None and not found["Website brief"]["hub"]
    assert steps(ev)["search"]["state"] == "done" and "2 workspaces" in steps(ev)["search"]["label"]

    # Someone else in the shared workspace gets their own view: no private page, none of Ada's home.
    seen = {c["title"] for c in cites(ask(grace, shared, "Who approves the website design and which class is train travel booked in?"))}
    assert "Website brief" in seen and not seen & {"Private plan", "Travel rules"}
    # The single-workspace assistant is unchanged.
    assert {c["title"] for c in cites(ask(ada, home, "website design train travel", agent="workspace"))} == {"Travel rules"}
    # Leaving a workspace ends access to it.
    me = next(m["id"] for m in ada.get(f"/api/workspaces/{shared}/members").json() if m["user"]["name"] == "Grace Hopper")
    assert ada.delete(f"/api/workspaces/{shared}/members/{me}").status_code == 204
    assert "Website brief" not in {c["title"] for c in cites(ask(grace, grace_home, "Who approves the website design?"))}


def test_scope_narrows_the_brain(user):
    c, ws = user
    a = page(c, ws, "Alpha", "The delivery window is Monday.")
    page(c, ws, "Beta", "The delivery window is Friday.")
    ev = ask(c, ws, "When is the delivery window and who owns the delivery plan?", scope={"document_ids": [a]})
    assert {x["title"] for x in cites(ev)} == {"Alpha"}


class Script(llm_mod.LLM):
    name = "script"
    base_url = "http://localhost:1"

    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []

    def stream(self, system, messages, max_tokens=None):
        self.calls.append((system, messages[-1]["content"]))
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        yield r


def test_a_model_plans_checks_and_answers(user, monkeypatch):
    c, ws = user
    page(c, ws, "Launch", "The launch date is 4 May.")
    page(c, ws, "Zebra handbook", "Zebra feeding happens at noon.")
    model = Script('["launch date"]', '["zebra feeding time"]', "On 4 May [1].")
    monkeypatch.setattr("app.routers.assistant.get_llm", lambda: model)
    ev = ask(c, ws, "When do we launch, and what else is going on at noon that day which the whole team should really know about?")
    s = steps(ev)
    assert s["plan"]["items"] == ["launch date"] and s["check"]["items"] == ["zebra feeding time"]
    assert "On 4 May" in text(ev) and "Zebra feeding" in model.calls[-1][1]

    # A model that plans badly costs nothing: the question is still split and answered.
    model = Script("I would search for things", "not sure", "Fine.")
    monkeypatch.setattr("app.routers.assistant.get_llm", lambda: model)
    ev = ask(c, ws, "When is the launch date and when is zebra feeding?")
    assert len(steps(ev)["plan"]["items"]) == 2 and text(ev) == "Fine."
    # A simple question goes straight to the answer.
    model = Script("Short.")
    monkeypatch.setattr("app.routers.assistant.get_llm", lambda: model)
    assert text(ask(c, ws, "When is the launch?")) == "Short." and len(model.calls) == 1


def invoice(c, ws, name, price, due, send=True, customer_email="", currency="INR"):
    r = c.post(f"/api/workspaces/{ws}/invoices", json={
        "customer": {"name": name, "email": customer_email}, "currency": currency, "issue_date": "2020-01-01", "due_date": str(due),
        "items": [{"description": "Work", "quantity": "1", "unit_price": price}]})
    assert r.status_code == 201, r.text
    if send:
        assert c.post(f"/api/workspaces/{ws}/invoices/{r.json()['id']}/status", json={"status": "sent"}).status_code == 200
    return r.json()


def test_money_questions_use_exact_figures_from_every_workspace():
    ada, home = signup()
    other = team(ada)
    late, soon = date.today() - timedelta(days=3), date.today() + timedelta(days=9)
    invoice(ada, home, "Acme", "1000.10", late)
    invoice(ada, other, "Acme", "2000.20", soon)
    invoice(ada, other, "Globex", "50", soon, currency="USD")
    invoice(ada, home, "Drafty", "999999", late, send=False)
    ev = ask(ada, home, "Who owes us money?")
    out = text(ev)
    assert "₹3,000.30" in out and "Of that, overdue: ₹1,000.10" in out and "$50.00" in out and "3 days overdue" in out
    assert "Drafty" not in out and "money" in steps(ev)
    grace, gws = signup("Grace Hopper")
    assert "Acme" not in text(ask(grace, gws, "Who owes us money?"))
    recs = ada.get(f"/api/workspaces/{home}/insights").json()["recommendations"]
    assert any("Acme is overdue" in r["text"] for r in recs)


def test_where_answers_go(user, monkeypatch):
    c, ws = user
    url = f"/api/workspaces/{ws}/assistant/where"
    assert c.get(url).json() == {"model": False, "outside": [], "hosted": None}
    model = llm_mod.ModaiRuntimeLLM("http://ollama:11434/v1", "m", "", fixed=True)
    monkeypatch.setattr("app.routers.assistant.get_llm", lambda: model)
    assert c.get(url).json() == {"model": True, "outside": [], "hosted": None}
    model.base_url = "https://api.openai.com/v1"
    assert c.get(url).json()["outside"] == ["api.openai.com"]


# ---------------------------------------------------------------- email


class Smtp(socketserver.StreamRequestHandler):
    def handle(self):
        say = lambda s: self.wfile.write(s.encode() + b"\r\n")  # noqa: E731
        box = self.server.box
        say("220 test")
        while line := self.rfile.readline().decode().strip():
            verb = line.split()[0].upper()
            if verb == "EHLO":
                say("250-test")
                say("250 AUTH PLAIN")
            elif verb == "AUTH":
                import base64

                ok = base64.b64decode(line.split()[2]).endswith(b"\0right-password")
                say("235 ok" if ok else "535 no")
            elif verb == "RCPT":
                say("550 no such person" if "nobody@" in line else "250 ok")
            elif verb == "DATA":
                say("354 go")
                data = b""
                while (part := self.rfile.readline()) != b".\r\n":
                    data += part
                box.append(email.message_from_bytes(data, policy=email.policy.default))
                say("250 ok")
            elif verb == "QUIT":
                say("221 bye")
                return
            else:
                say("250 ok")


@pytest.fixture
def smtp():
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Smtp)
    srv.box = []
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv
    srv.shutdown()
    srv.server_close()


@pytest.fixture
def secret(monkeypatch):
    monkeypatch.setattr(get_settings(), "secret_key", "k" * 40)
    monkeypatch.setattr(get_settings(), "public_url", "https://modai.example.com")


URL = "/api/admin/email"


def settings_for(srv, **kw):
    return {"host": "127.0.0.1", "port": srv.server_address[1], "security": "none", "username": "post", "password": "right-password",
            "from_address": "billing@studio.example.com", "from_name": "Studio", **kw}


def test_email_settings_are_tested_and_encrypted(smtp, secret):
    c, _ = signup()
    r = c.put(URL, json=settings_for(smtp, password="wrong"))
    assert r.status_code == 400 and "app password" in r.text and c.get(URL).json()["email"] is None
    r = c.put(URL, json=settings_for(smtp))
    assert r.status_code == 200 and r.json()["tested"] == "ada@example.com" and smtp.box[-1]["To"] == "ada@example.com"
    assert "right-password" not in r.text + c.get(URL).text
    with SessionLocal() as db:
        assert "right-password" not in str(db.get(PlatformSetting, mailer.KEY).value)
    # The saved password stays usable, but only for the same server and account.
    assert c.put(URL, json=settings_for(smtp, password="", everyone=True)).status_code == 200
    assert c.put(URL, json=settings_for(smtp, password="", username="other")).status_code == 400
    assert "TLS" in c.put(URL, json=settings_for(smtp, host="smtp.example.com")).text
    grace, _ = signup("Grace Hopper")
    assert grace.get(URL).status_code == 403 and grace.put(URL, json=settings_for(smtp)).status_code == 403
    assert c.delete(URL).json()["email"] is None and c.get("/api/email").json() == {"set_up": False, "can_send": False}


def test_invoice_by_email(smtp, secret):
    c, ws = signup()
    inv = invoice(c, ws, "Acme", "100", date.today(), send=False)
    url = f"/api/workspaces/{ws}/invoices/{inv['id']}/email"
    body = {"to": "pay@acme.example.com", "subject": "Invoice\r\nBcc: x@example.com", "message": "Hello,\n\nThe invoice is attached."}
    assert c.post(url, json=body).json()["error"]["code"] == "email_off"
    c.put(URL, json=settings_for(smtp))

    # A refused message leaves the draft a draft.
    assert "refused" in c.post(url, json={**body, "to": "nobody@acme.example.com"}).text
    assert c.get(url.removesuffix("/email")).json()["status"] == "draft"

    r = c.post(url, json=body)
    assert r.status_code == 200 and r.json()["status"] == "sent"
    m = smtp.box[-1]
    assert m["To"] == "pay@acme.example.com" and m["Bcc"] is None and "billing@studio.example.com" in m["From"] and m["Reply-To"] == "ada@example.com"
    pdf = next(m.iter_attachments())
    assert pdf.get_filename() == f"{inv['number']}.pdf" and pdf.get_content().startswith(b"%PDF")
    assert "attached" in m.get_body().get_content()
    with SessionLocal() as db:
        assert db.query(AuditEvent).filter_by(action="invoice.emailed").count() == 1
    c.post(f"/api/workspaces/{ws}/invoices/{inv['id']}/status", json={"status": "void"})
    assert c.post(url, json=body).status_code == 409


def test_who_may_send_and_how_much(smtp, secret, monkeypatch):
    c, _ = signup()
    grace, gws = signup("Grace Hopper")
    inv = invoice(grace, gws, "Acme", "100", date.today())
    url = f"/api/workspaces/{gws}/invoices/{inv['id']}/email"
    body = {"to": "a@acme.example.com", "subject": "Invoice", "message": "Hi"}
    c.put(URL, json=settings_for(smtp))
    assert grace.post(url, json=body).status_code == 403 and grace.get("/api/email").json() == {"set_up": True, "can_send": False}
    c.put(URL, json=settings_for(smtp, everyone=True))
    monkeypatch.setattr(mailer, "DAILY_LIMIT", 1)
    assert grace.post(url, json=body).status_code == 200
    assert grace.post(url, json=body).status_code == 429
    assert c.post(url, json=body).status_code == 404  # an administrator still can't reach into her workspace


def test_invitations_by_email(smtp, secret):
    c, _ = signup()
    ws = team(c)
    c.put(URL, json=settings_for(smtp))
    r = c.post(f"/api/workspaces/{ws}/invites/email", json={"emails": ["grace@example.com", "nobody@example.com", "grace@example.com"], "role": "viewer"})
    assert r.json()["sent"] == ["grace@example.com"] and r.json()["failed"][0]["email"] == "nobody@example.com"
    assert len(c.get(f"/api/workspaces/{ws}/invites").json()) == 1  # nothing left behind for the one that failed
    link = next(w for w in smtp.box[-1].get_content().split() if "/join#" in w)
    assert link.startswith("https://modai.example.com/join#")
    grace, _ = signup("Grace Hopper")
    assert grace.post("/api/invites/accept", json={"token": link.split("#")[1]}).status_code == 200
    assert grace.post(f"/api/workspaces/{ws}/invites/email", json={"emails": ["x@example.com"]}).status_code == 403
