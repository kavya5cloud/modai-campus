"""Invoices and PDFs: reading requests, exact totals, permissions, and the assistant's makers."""

import base64
import json
import re
from datetime import date, timedelta
from decimal import Decimal

import pymupdf
import pytest

from app.routers import assistant
from app.services import invoice_reader, invoices, makers, pdf
from app.services.llm import LLM
from tests.conftest import signup, sse_events, team
from tests.test_mcp import call, token


def pdf_text(data: bytes) -> str:
    assert data.startswith(b"%PDF")
    with pymupdf.open("pdf", data) as d:
        return " ".join("\n".join(p.get_text() for p in d).split())


def body(**kw):
    return {"customer": {"name": "Acme Corp"}, "currency": "USD", "issue_date": "2027-01-01", "due_date": "2027-01-31",
            "items": [{"description": "Design", "quantity": 10, "unit": "hours", "unit_price": "50"}], **kw}


class Chat:
    def __init__(self, c, ws):
        self.c, self.ws = c, ws
        self.id = c.post(f"/api/workspaces/{ws}/assistant/conversations", json={}).json()["id"]

    def say(self, text):
        r = self.c.post(f"/api/workspaces/{self.ws}/assistant/conversations/{self.id}/messages", json={"content": text})
        assert r.status_code == 200, r.text
        ev = sse_events(r)
        assert ev[-1]["type"] == "done"
        return "".join(e["text"] for e in ev if e["type"] == "delta")

    def file(self, reply):
        r = self.c.get(re.search(r"\]\((/api/[^)]+/pdf)\)", reply)[1])
        assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and "attachment" in r.headers["content-disposition"]
        return pdf_text(r.content)


# ---------------------------------------------------------------- arithmetic


def test_totals_are_exact_and_rounded_per_line():
    d = invoices.InvoiceData(**body(items=[{"description": "a", "quantity": "3", "unit_price": "0.335"}, {"description": "b", "quantity": 1, "unit_price": "0.1"}],
                                    discount_percent=10, tax_rate="18", tax_label="GST"))
    # 1.005 rounds half up to 1.01; 1.11 - 0.11 = 1.00; tax 0.18
    assert {k: str(v) for k, v in invoices.totals(d).items()} == {"subtotal": "1.11", "discount": "0.11", "tax": "0.18", "total": "1.18"}


@pytest.mark.parametrize("value,currency,expected", [
    ("150000", "INR", "₹1,50,000.00"), ("12345678.5", "INR", "₹1,23,45,678.50"), ("999", "INR", "₹999.00"),
    ("1234567.891", "USD", "$1,234,567.891"), ("1200", "JPY", "¥1,200"), ("-5", "EUR", "-€5.00"), ("10", "AED", "AED 10.00")])
def test_money(value, currency, expected):
    assert invoices.money(Decimal(value), currency) == expected


# ---------------------------------------------------------------- reading requests without a model


@pytest.mark.parametrize("text,customer,items,extra", [
    ("Create an invoice for Acme Corp: 10 hours of design at $50/hour, 2 logos @ 200 each, 18% GST, due in 15 days, 10% discount", "Acme Corp",
     [("Design", 10, 50), ("Logos", 2, 200)], {"currency": "USD", "tax_rate": 18, "tax_label": "GST", "due_days": 15, "discount_percent": 10}),
    ("make an invoice to Globex for website design ₹1,50,000 plus 18% GST", "Globex", [("Website design", 1, 150000)], {"currency": "INR", "tax_rate": 18}),
    ("Invoice Acme $500 for consulting", "Acme", [("Consulting", 1, 500)], {"currency": "USD"}),
    ("please bill Northwind Traders 3 months of hosting at 40 euros per month, net 15", "Northwind Traders", [("Hosting", 3, 40)], {"currency": "EUR", "due_days": 15}),
    ("Create an invoice for web design at $500 to Acme", "Acme", [("Web design", 1, 500)], {}),
    ("Make a bill to Ravi & Sons for 2 laptops at Rs. 45,000 each and 1 printer at Rs 12,500. Due 2027-02-01", "Ravi & Sons",
     [("Laptops", 2, 45000), ("Printer", 1, 12500)], {"currency": "INR", "due_date": date(2027, 2, 1)}),
    ("invoice for University of Delhi for design and development at 1.5 lakh rupees", "University of Delhi", [("Design and development", 1, 150000)], {"currency": "INR"}),
    ("invoice for Acme: three workshops for $600", "Acme", [("Workshops", 3, 200)], {}),  # a total, not a unit price
])
def test_reads_plain_requests(text, customer, items, extra):
    f = invoice_reader.read(text, date(2027, 1, 1))
    assert f["customer"]["name"] == customer
    assert [(i["description"], i["quantity"], i["unit_price"]) for i in f["items"]] == items
    assert {k: f[k] for k in extra} == extra


def test_ambiguous_dates_are_not_guessed():
    assert invoice_reader._date("03/04/2027", date(2027, 1, 1)) is None
    assert invoice_reader._date("25/04/2027", date(2027, 1, 1)) == date(2027, 4, 25)


@pytest.mark.parametrize("text,expected", [
    ("Create an invoice for Acme", "invoice"), ("can you make me a GST invoice for Acme", "invoice"), ("Invoice Acme $500", "invoice"),
    ("What does the uploaded PDF say?", None), ("Which invoices are overdue?", None), ("Summarize the invoice from Acme", None),
    ("How do I create an invoice?", None), ("Invoice number 12 was late, why?", None), ("Bill said the launch is Friday", None), ("invoice approval policy", None),
    ("Turn that into a PDF", "pdf"), ("Export the Quarterly update as a PDF", "pdf"), ("Write a PDF report on onboarding", "pdf"),
    ("Create a summary of the uploaded pdf", None), ("What is our leave policy?", None)])
def test_intent(text, expected):
    assert makers.intent(text, None) == expected


# ---------------------------------------------------------------- the assistant


def test_assistant_makes_then_changes_an_invoice():
    c, ws = signup()
    chat = Chat(c, ws)
    reply = chat.say("Create an invoice for Acme Corp: 10 hours of design at $50/hour, due in 15 days")
    assert "INV-0001" in reply and "$500.00" in reply
    text = chat.file(reply)
    assert "Acme Corp" in text and "$500.00" in text and "DRAFT" in text
    reply = chat.say("add 18% GST")
    assert "Updated **INV-0001**" in reply and "$590.00" in reply and "$590.00" in chat.file(reply)
    assert "$708.00" in chat.say("change the rate to $60")
    saved = c.get(f"/api/workspaces/{ws}/invoices").json()
    assert len(saved) == 1 and saved[0]["total"] == "708.00" and saved[0]["due_date"] == (date.today() + timedelta(days=15)).isoformat()
    assert "marked paid" in chat.say("mark it as paid")
    assert "Only drafts can be changed" in chat.say("add 5% discount")
    # An ordinary question afterwards is still answered as a question.
    assert "INV-" not in chat.say("What is our leave policy?")
    assert len(c.get(f"/api/workspaces/{ws}/invoices").json()) == 1


def test_assistant_asks_for_what_is_missing_and_never_invents_a_price():
    c, ws = signup()
    chat = Chat(c, ws)
    assert "Who is the invoice for" in chat.say("Create an invoice")
    reply = chat.say("Acme Corp")
    assert "Acme Corp" in reply and "price" in reply
    assert c.get(f"/api/workspaces/{ws}/invoices").json() == []
    reply = chat.say("website design, 5000")
    assert "Website design" in reply and "5,000.00" in reply
    assert "What should I charge for website design" in Chat(c, ws).say("Create an invoice for Acme for website design").replace("what", "What").replace("Website", "website")


def test_viewers_cannot_make_invoices():
    owner, _ = signup()
    viewer, _ = signup("Vic Viewer")
    ws = team(owner, viewer, roles=["viewer"])
    assert "editor role" in Chat(viewer, ws).say("Create an invoice for Acme for hosting at $20")
    assert viewer.post(f"/api/workspaces/{ws}/invoices", json=body()).status_code == 403
    assert viewer.put(f"/api/workspaces/{ws}/invoices/profile", json={"name": "Mine"}).status_code == 403


class FakeModel(LLM):
    name = "fake"

    def __init__(self, reply):
        self.reply, self.asked = reply, []

    def stream(self, system, messages, max_tokens=None):
        self.asked.append(messages[-1]["content"])
        yield self.reply


def test_model_can_use_a_rate_from_a_document(monkeypatch):
    c, ws = signup()
    c.post(f"/api/workspaces/{ws}/documents", json={"title": "Acme contract", "content_md": "Acme Corp contract: consulting is billed at 135 USD per hour."})
    reply = {"customer": {"name": "Acme Corp"}, "currency": "USD", "items": [{"description": "Consulting", "quantity": 8, "unit": "hours", "unit_price": 135}]}
    monkeypatch.setattr(assistant, "get_llm", lambda: FakeModel("Sure:\n```json\n" + json.dumps(reply) + "\n```"))
    out = Chat(c, ws).say("Create an invoice for Acme Corp for 8 hours of consulting at our contract rate")
    assert "$1,080.00" in out and "Acme contract" in out


def test_model_prices_without_a_basis_are_dropped(monkeypatch):
    c, ws = signup()
    reply = {"customer": {"name": "Acme Corp"}, "items": [{"description": "Consulting", "quantity": 8, "unit_price": 999}], "tax_rate": 7}
    monkeypatch.setattr(assistant, "get_llm", lambda: FakeModel(json.dumps(reply)))
    out = Chat(c, ws).say("Create an invoice for Acme Corp for 8 hours of consulting")
    assert "999" not in out and "what should I charge for" in out
    assert c.get(f"/api/workspaces/{ws}/invoices").json() == []


# ---------------------------------------------------------------- API


def test_profile_numbering_and_reuse():
    c, ws = signup()
    p = {"name": "Studio Lovelace", "address": "1 Analytical Way\nLondon", "tax_id": "GB123", "payment_details": "Sort 00-00-00", "currency": "GBP", "tax_label": "VAT", "tax_rate": 20, "terms_days": 7, "prefix": "SL/"}
    assert c.put(f"/api/workspaces/{ws}/invoices/profile", json=p).status_code == 200
    chat = Chat(c, ws)
    reply = chat.say("Invoice Acme for hosting at 100")
    text = chat.file(reply)
    assert "SL/0001" in reply and "£120.00" in reply
    assert all(x in text for x in ("Studio Lovelace", "1 Analytical Way", "GB123", "Sort 00-00-00", "VAT (20%)"))
    r = c.post(f"/api/workspaces/{ws}/invoices", json=body(customer={"name": "Globex", "address": "5 Main St", "tax_id": "G-1"}))
    assert r.json()["number"] == "SL/0002"
    assert "5 Main St" in Chat(c, ws).file(chat.say("Invoice globex for support at 10"))


def test_editing_status_and_validation():
    c, ws = signup()
    base = f"/api/workspaces/{ws}/invoices"
    inv = c.post(base, json=body()).json()
    url = f"{base}/{inv['id']}"
    assert inv["totals"]["total"] == "$500.00" and inv["next_status"] == ["sent", "paid", "void"]
    assert c.put(url, json=body(tax_rate=10)).json()["total_text"] == "$550.00"
    for bad in (body(items=[]), body(due_date="2026-12-01"), body(customer={"name": " "}), body(discount_amount="9999"), body(currency="rupee"),
                body(items=[{"description": "x", "quantity": -1, "unit_price": 1}])):
        assert c.put(url, json=bad).status_code == 422
    assert c.get(f"{url}/preview.png").content.startswith(b"\x89PNG")
    assert c.post(f"{url}/status", json={"status": "sent"}).json()["overdue"] is False
    assert c.put(url, json=body()).status_code == 409 and c.delete(url).status_code == 409
    c.post(f"{url}/status", json={"status": "void"})
    assert c.post(f"{url}/status", json={"status": "paid"}).status_code == 409
    draft = c.post(base, json=body()).json()
    assert c.delete(f"{base}/{draft['id']}").status_code == 204


def test_other_workspaces_cannot_see_invoices_or_pdfs():
    c, ws = signup()
    other, other_ws = signup("Bob Brown")
    inv = c.post(f"/api/workspaces/{ws}/invoices", json=body()).json()
    for path in ("", "/pdf", "/preview.png"):
        assert other.get(f"/api/workspaces/{ws}/invoices/{inv['id']}{path}").status_code == 404
        assert other.get(f"/api/workspaces/{other_ws}/invoices/{inv['id']}{path}").status_code == 404
    link = re.search(r"\]\((/api/[^)]+)\)", Chat(c, ws).say("Write a PDF report on onboarding"))[1]
    assert c.get(link).status_code == 200 and other.get(link).status_code == 404
    assert other.get(link.replace(ws, other_ws)).status_code == 404


# ---------------------------------------------------------------- PDFs


def test_document_and_answer_pdfs():
    c, ws = signup()
    md = "Intro ₹500 नमस्ते\n\n| Item | Cost |\n| --- | --- |\n| Desk | 40 |\n\n- [x] done\n\n<script>alert(1)</script>\n\n![logo](file:///etc/passwd)"
    d = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Quarterly update", "content_md": md}).json()
    r = c.get(f"/api/workspaces/{ws}/documents/{d['id']}/pdf")
    text = pdf_text(r.content)
    assert 'filename="Quarterly-update.pdf"' in r.headers["content-disposition"]
    assert all(x in text for x in ("Quarterly update", "₹500", "Desk", "<script>", "[logo]")) and "root:" not in text
    chat = Chat(c, ws)
    assert "Desk" in chat.file(chat.say("Export the Quarterly update as a PDF"))
    chat.say("What does the quarterly update cover?")
    again = chat.file(chat.say("Turn that into a PDF"))
    assert "Quarterly update" in again and "/api/" not in again


def test_long_pdf_is_paged():
    data = pdf.from_markdown("Long", "\n\n".join(f"Paragraph {i}" for i in range(200)))
    with pymupdf.open("pdf", data) as d:
        assert d.page_count > 3 and f"2 / {d.page_count}" in d[1].get_text() and "Paragraph 199" in d[-1].get_text()


def test_private_documents_stay_private_as_pdfs():
    owner, _ = signup()
    member, _ = signup("Mia Member")
    ws = team(owner, member)
    d = owner.post(f"/api/workspaces/{ws}/documents", json={"title": "Salary plan", "content_md": "secret", "visibility": "private"}).json()
    assert member.get(f"/api/workspaces/{ws}/documents/{d['id']}/pdf").status_code == 404
    assert d["id"] not in Chat(member, ws).say("Export the Salary plan as a PDF")


# ---------------------------------------------------------------- agents over MCP


def test_agent_tools():
    c, ws = signup()
    read, write = token(c)["token"], token(c, "write", name="w")["token"]
    args = {"customer": {"name": "Acme"}, "items": [{"description": "Audit", "quantity": 2, "unit_price": 0.1}], "currency": "USD", "tax_rate": 10}
    assert call(read, "create_invoice", **args)["isError"]
    made = call(write, "create_invoice", **args)["structuredContent"]
    assert made["total"] == "0.22" and made["status"] == "draft"
    assert call(write, "create_invoice", customer={"name": "Acme"}, items=[])["isError"]
    assert "INV-0001 Acme: $0.22" in call(read, "list_invoices")["content"][0]["text"]
    blob = call(read, "export_pdf", invoice_id=made["id"])["content"][1]["resource"]
    assert "Audit" in pdf_text(base64.b64decode(blob["blob"]))
    other, _ = signup("Bob Brown")
    assert call(token(other)["token"], "export_pdf", invoice_id=made["id"])["isError"]
