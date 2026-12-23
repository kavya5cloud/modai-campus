"""Things the assistant can make in a conversation: invoices and PDFs.

`intent` is a cheap check on the wording, so ordinary questions ("what does the PDF say?", "which
invoices are overdue?") go to normal question answering. The makers write the reply themselves, with
links to the finished file.
"""

import re
import uuid
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.models import Document, Invoice, Membership, Message
from app.services import invoice_reader, invoices
from app.services.ai_ops import OFFLINE_NOTE
from app.services.llm import LLM
from app.services.permissions import role_at_least, visible_documents_clause
from app.services.retrieval import Hit

# Stored as the message's provider, so a follow-up knows what it follows.
MADE, ASKED = "invoice", "invoice-question"

_MAKE = r"(?:make|create|generate|prepare|draft|write|raise|issue|produce|build|do|get|give|send|need|want|like)"
_INVOICE = re.compile(
    rf"^(?:\W*(?:please|kindly|hi|hey|hello|ok|okay|now|then|and|also)\W+)*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i(?:'d|\s+would)?\s+|we\s+|let'?s\s+)?"
    rf"(?:{_MAKE}\b(?:\s+to\s+{_MAKE})?(?:\s+(?:me|us))?(?:\s+(?:up|out))?\s+(?:an?\s+|the\s+|new\s+|another\s+|\d+%?\s+|gst\s+|tax\s+|pdf\s+|draft\s+)*(?:invoice|bill)\b(?!\s+of\b)"
    r"|(?:an?\s+|new\s+)?(?:gst\s+|tax\s+)?invoice\s+(?:for|to)\s|invoice\s+(?!is|was|are|has|number|status|\w+\s+(?:is|was))[A-Z]|bill\s+(?!of|is|was)[A-Z])",
    re.I,
)
_INVOICE_NAME = re.compile(r"^\W*(?:please\s+)?(?:invoice|bill)\s+[a-z]", re.S)
_CHANGE = re.compile(r"\b(?:add|include|remove|delete|drop|change|make|set|update|rename|apply|give|no|without|due|discount|off|tax|gst|vat|price|rate|quantity|currency|net|mark)\b", re.I)
_PDF = re.compile(r"\b(?:as|to|into|in)\s+(?:an?\s+)?(?:\w+\s+){0,2}?pdfs?\b|\ban?\s+(?:(?!of\b|the\b)\w+\s+){0,3}?pdf\b|\bpdf\s+(?:of|version|report|file|copy|for|about|on|summary)\b|^\W*(?:pdf|export|download)\b", re.I)
_PDF_VERB = re.compile(r"\b(?:make|create|generate|export|convert|turn|save|download|give|send|produce|prepare|write|draft|build|get|need|want|put|summari[sz]e|print)\b|^\W*pdf\b", re.I)
_PDF_READ = re.compile(r"^\W*(?:what|which|who|when|where|why|how|does|do|is|are|did)\b", re.I)
_THAT = re.compile(r"\b(?:that|this|it|above|the\s+(?:answer|reply|response|summary|last\s+\w+)|your\s+(?:answer|reply))\b", re.I)
# Lines the assistant added around an answer; they don't belong in the exported file.
_FILE_LINE = re.compile(r"(?m)^\[[^\]\n]+\]\(/api/workspaces/[^)\n]+/pdf\).*$\n?")


def intent(text: str, last: Message | None) -> str | None:
    if _INVOICE.search(text) and not (re.match(r"^\W*bill\s", text, re.I) and not re.search(r"\d", text)):
        if not text.lstrip().lower().startswith(("invoice ", "bill ")) or not _INVOICE_NAME.match(text) or re.search(r"\d|\bfor\b", text):
            return "invoice"
    if last is not None and last.provider == ASKED and not _PDF_READ.match(text):
        return "invoice"
    if last is not None and last.provider == MADE and _CHANGE.search(text) and not _PDF_READ.match(text):
        return "invoice_change"
    if _PDF.search(text) and _PDF_VERB.search(text) and not _PDF_READ.match(text):
        return "pdf"
    return None


def _role_note(member: Membership) -> str | None:
    if role_at_least(member.role, "editor"):
        return None
    return "You can view this workspace but not add to it, so I can't create an invoice here. Ask an owner or admin for the editor role."


def _cell(s: str) -> str:
    return re.sub(r"([|\\`*_\[\]<>])", r"\\\1", " ".join(s.split()))


def invoice_message(inv: Invoice, lead: str, notes: list[str]) -> str:
    d = invoices.InvoiceData(**inv.data)
    t, cur = invoices.totals(d), d.currency
    rows = "\n".join(
        f"| {_cell(i.description)} | {invoices.plain(i.quantity)}{' ' + _cell(i.unit) if i.unit else ''} | {invoices.money(i.unit_price, cur)} | {invoices.money(invoices.line_total(i, cur), cur)} |"
        for i in d.items
    )
    if t["discount"] or d.tax_rate:
        rows += f"\n| Subtotal | | | {invoices.money(t['subtotal'], cur)} |"
    if t["discount"]:
        rows += f"\n| Discount | | | {invoices.money(-t['discount'], cur)} |"
    if d.tax_rate:
        rows += f"\n| {_cell(d.tax_label)} ({invoices.plain(d.tax_rate)}%) | | | {invoices.money(t['tax'], cur)} |"
    rows += f"\n| **Total** | | | **{invoices.money(t['total'], cur)}** |"
    base = f"/api/workspaces/{inv.workspace_id}/invoices/{inv.id}/pdf"
    text = f"{lead}\n\n| Item | Quantity | Price | Amount |\n| --- | --- | --- | --- |\n{rows}\n\nDue {invoices.nice_date(d.due_date)}.\n\n"
    text += f"[{inv.number}.pdf]({base})\n\n[Review or edit it](/invoices/{inv.id}) before you send it."
    if notes:
        text += "\n\n" + "\n".join(f"- {n}" for n in notes)
    return text


def _missing(found: dict) -> str | None:
    """One question for whatever is still needed, or None."""
    who, what = not found.get("customer", {}).get("name"), not found.get("items")
    unpriced = found.get("unpriced") or []
    price = f"what should I charge for {', '.join(unpriced[:5])}" if unpriced else "what are you billing for, and at what price"
    if who and what:
        return f"Who is the invoice for, and {price}? For example: “Acme Corp, 10 hours of design at $50 an hour”."
    if who:
        return "Who is the invoice for? The customer's name is enough; an address and tax number are optional."
    if what:
        name = _cell(found["customer"]["name"])
        return f"For the invoice to **{name}**: {price}? I only use prices you give me or that are in your documents."
    return None


def _request_text(history: list[Message], text: str) -> str:
    """The original request plus the answers given since, when the last replies were questions."""
    parts = [text]
    for m in reversed(history):
        if m.role == "assistant":
            if m.provider != ASKED:
                break
        else:
            parts.insert(0, m.content)
    return "\n".join(parts)


def _due(found: dict) -> dict:
    days = found.pop("due_days", None)
    if days is not None and not found.get("due_date"):
        found["due_date"] = (found.get("issue_date") or date.today()) + timedelta(days=days)
    return found


def make_invoice(db: Session, member: Membership, llm: LLM, text: str, history: list[Message], hits: list[Hit]) -> tuple[str, str, list[Hit], Invoice | None]:
    """Returns (reply, provider marker, passages used, invoice)."""
    if note := _role_note(member):
        return note, llm.name, [], None
    request = _request_text(history, text)
    found = invoice_reader.read(request)
    asked_who = bool(history) and history[-1].provider == ASKED and "Who is the invoice for" in history[-1].content
    if asked_who and not found.get("customer"):
        # The reply to "who is it for?" is the name itself.
        name = re.split(r"[,;:\n]|\s(?:for|at)\s|\s(?=\d)", text.strip(), maxsplit=1)[0].strip(" .")
        if 1 < len(name) <= 200 and not name[0].isdigit():
            found = invoice_reader.read(f"{request[: -len(text)]}{text.strip()[len(name):]}") | {"customer": {"name": name}}
    used: list[Hit] = []
    if llm.generative:
        sources = "\n\n".join(f"{h.title}\n{h.content}" for h in hits)
        smart = invoice_reader.read_with_model(llm, request, sources)
        found = {**found, **{k: v for k, v in smart.items() if v not in ([], {}, None)}}
        if found.get("items"):
            found["unpriced"] = smart.get("unpriced", [])
        own = invoice_reader.numbers_in(request)
        borrowed = {Decimal(i["unit_price"]).normalize() for i in found.get("items", [])} - own
        used = [h for h in hits if borrowed & invoice_reader.numbers_in(h.content)][:3]
    if question := _missing(found):
        return question, ASKED, [], None

    left_out = found.pop("unpriced", [])
    found = _due(found)
    profile = invoices.get_profile(db, member.workspace_id)
    notes = []
    if before := invoices.previous_customer(db, member.workspace_id, found["customer"]["name"]):
        party, currency = before
        found["customer"] = {**party.model_dump(), **found["customer"]}
        if "currency" not in found:
            found["currency"] = currency
        if party.address or party.tax_id:
            notes.append(f"I reused the details from your last invoice to {_cell(party.name)}.")
    data = invoices.build(member, profile, found)
    inv = invoices.create(db, member, data)
    if used:
        notes.insert(0, "Prices you didn't state came from " + ", ".join(f"{_cell(h.title)} [{n}]" for n, h in enumerate(used, 1)) + ". Please check them.")
    if left_out:
        notes.append(f"Left out, because I had no price: {', '.join(_cell(x) for x in left_out[:5])}.")
    if "currency" not in found:
        notes.append(f"You didn't mention a currency, so I used {data.currency}.")
    if not data.tax_rate:
        notes.append("No tax is included. Say “add 18% GST”, for example, to add it.")
    if not profile.name:
        notes.append("It shows your workspace's name as the seller. Add your business name, address and payment details under [Invoices](/invoices), and they'll appear on every new invoice.")
    return invoice_message(inv, f"Draft invoice **{inv.number}** for **{_cell(data.customer.name)}** is ready.", notes), MADE, used, inv


def last_invoice(db: Session, member: Membership, last: Message | None) -> Invoice | None:
    m = re.search(r"/invoices/([0-9a-f-]{36})\)", last.content if last else "")
    inv = db.get(Invoice, uuid.UUID(m[1])) if m else None
    return inv if inv and inv.workspace_id == member.workspace_id else None


def change_invoice(db: Session, member: Membership, llm: LLM, text: str, last: Message) -> tuple[str, str, Invoice] | None:
    """Apply a follow-up to the invoice just made. None when the message isn't about it after all."""
    inv = last_invoice(db, member, last)
    if not inv or _role_note(member):
        return None
    if m := re.search(r"\bmark(?:\s+(?:it|this|that|the\s+invoice))?\s+(?:as\s+)?(sent|paid|void)\b", text, re.I):
        invoices.set_status(db, inv, m[1].lower())
        return f"**{inv.number}** is now marked {inv.status}.\n\n[Open it](/invoices/{inv.id})", MADE, inv
    found = _due(invoice_reader.read_change(text, inv.data))
    if llm.generative:
        smart = invoice_reader.read_with_model(llm, text, current=inv.data)
        smart.pop("unpriced", None)
        # What the rules read is exact; the model fills in the rest.
        found = {**{k: v for k, v in smart.items() if v}, **found}
    if not found:
        return None
    if "customer" in found:
        found["customer"] = {**inv.data["customer"], **found["customer"]}
    if "due_date" not in found and found.get("issue_date"):
        found["due_date"] = max(found["issue_date"], date.fromisoformat(inv.data["due_date"]))
    data = invoices.validated({**inv.data, **{k: v for k, v in found.items() if v is not None}})
    if data == invoices.InvoiceData(**inv.data):
        return None
    invoices.update(db, inv, data)
    return invoice_message(inv, f"Updated **{inv.number}** for **{_cell(data.customer.name)}**.", []), MADE, inv


# ---------------------------------------------------------------- PDFs


def named_document(db: Session, member: Membership, text: str) -> Document | None:
    """The document whose title appears in the request, if the person can see one."""
    docs = db.scalars(select(Document).where(Document.workspace_id == member.workspace_id, Document.is_template.is_(False),
                                             visible_documents_clause(member.user_id)).order_by(Document.updated_at.desc()).limit(1000)).all()
    low = " ".join(text.lower().split())
    named = [d for d in docs if len(d.title.strip()) > 3 and re.search(rf"(?<!\w){re.escape(' '.join(d.title.lower().split()))}(?!\w)", low)]
    return max(named, key=lambda d: len(d.title), default=None)


def refers_back(text: str) -> bool:
    """ "Turn that into a PDF", as opposed to asking for something new."""
    rest = re.sub(r"\b(?:please|can|could|you|me|now|as|to|into|in|a|an|pdf|file|make|create|generate|export|convert|turn|save|download|give|send|get|put|print|i|want|need|the|of|version|copy|format)\b|\W", "", text, flags=re.I)
    return bool(_THAT.search(text)) and len(rest) < 25 or not rest


def topic(text: str) -> str:
    """The request without the words about the file format."""
    t = re.sub(r"\b(?:as|to|into|in)\s+(?:an?\s+)?(?:downloadable\s+)?pdf(?:\s+(?:file|format|document))?\b", "", text, flags=re.I)
    t = re.sub(r"\bpdf\s+(?=report|summary|document|file|version|copy)", "", t, flags=re.I)
    t = re.sub(r"\bpdf\b", "document", t, flags=re.I)
    return " ".join(t.split()) or text


def message_pdf_link(workspace_id, message_id, title: str) -> str:
    from app.services.pdf import filename

    return f"[{filename(title)}](/api/workspaces/{workspace_id}/assistant/messages/{message_id}/pdf)"


def body_only(md: str) -> str:
    """An answer without the file links and offline notice added around it."""
    return _FILE_LINE.sub("", md).replace(OFFLINE_NOTE.strip(), "").strip()
