"""Invoices: the data model, exact arithmetic, numbering and the printed page.

Amounts are always computed here with decimals. A language model may read a request, but it never
adds anything up, and it never decides a price (see invoice_reader.py).
"""

import struct
import uuid
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from html import escape

from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import case, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, object_session

from app.core.errors import AppError, Conflict
from app.models import BillingProfile, Invoice, Membership, utcnow
from app.services import activity, business, pdf

SYMBOLS = {"INR": "₹", "USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥", "AUD": "A$", "CAD": "C$", "SGD": "S$"}
NO_CENTS = {"JPY", "KRW", "VND", "CLP", "ISK", "XAF", "XOF"}
MAX_TOTAL = Decimal("99999999999999")
# What each status may become. Only drafts can be edited.
NEXT_STATUS = {"draft": ("sent", "paid", "void"), "sent": ("paid", "draft", "void"), "paid": ("sent",), "void": ()}


class Party(BaseModel):
    name: str = Field(default="", max_length=200)
    address: str = Field(default="", max_length=1000)
    email: str = Field(default="", max_length=320)
    tax_id: str = Field(default="", max_length=60)


class Item(BaseModel):
    description: str = Field(min_length=1, max_length=500)
    quantity: Decimal = Field(default=Decimal(1), gt=0, le=10**7, decimal_places=3)
    unit: str = Field(default="", max_length=30)
    unit_price: Decimal = Field(ge=0, le=10**11, decimal_places=4)


def _currency(v: str) -> str:
    v = v.strip().upper()
    if len(v) != 3 or not v.isascii() or not v.isalpha():
        raise ValueError("Use a three-letter currency code such as INR or USD.")
    return v


class InvoiceData(BaseModel):
    seller: Party = Party()
    customer: Party
    currency: str = "USD"
    issue_date: date = Field(default_factory=date.today)
    due_date: date
    items: list[Item] = Field(min_length=1, max_length=200)
    discount_percent: Decimal = Field(default=Decimal(0), ge=0, le=100, decimal_places=3)
    discount_amount: Decimal = Field(default=Decimal(0), ge=0, le=10**11, decimal_places=2)
    tax_label: str = Field(default="Tax", max_length=30)
    tax_rate: Decimal = Field(default=Decimal(0), ge=0, le=100, decimal_places=3)
    notes: str = Field(default="", max_length=2000)
    payment_details: str = Field(default="", max_length=1000)

    _cur = field_validator("currency")(_currency)

    @model_validator(mode="after")
    def _sensible(self):
        self.customer.name = self.customer.name.strip()
        if not self.customer.name:
            raise ValueError("Add the customer's name.")
        if self.due_date < self.issue_date:
            raise ValueError("The due date is before the invoice date.")
        t = totals(self)
        if t["discount"] > t["subtotal"]:
            raise ValueError("The discount is larger than the invoice.")
        if t["total"] > MAX_TOTAL:
            raise ValueError("The total is too large.")
        return self


class Profile(BaseModel):
    """Business details and defaults for new invoices."""

    name: str = Field(default="", max_length=200)
    address: str = Field(default="", max_length=1000)
    email: str = Field(default="", max_length=320)
    tax_id: str = Field(default="", max_length=60)
    payment_details: str = Field(default="", max_length=1000)
    currency: str = "USD"
    tax_label: str = Field(default="Tax", max_length=30)
    tax_rate: Decimal = Field(default=Decimal(0), ge=0, le=100, decimal_places=3)
    terms_days: int = Field(default=30, ge=0, le=365)
    prefix: str = Field(default="INV-", max_length=20, pattern=r"^[A-Za-z0-9/_-]*$")

    _cur = field_validator("currency")(_currency)


# ---------------------------------------------------------------- arithmetic and formatting


def _q(v: Decimal, currency: str) -> Decimal:
    return v.quantize(Decimal(1) if currency in NO_CENTS else Decimal("0.01"), ROUND_HALF_UP)


def line_total(item: Item, currency: str) -> Decimal:
    return _q(item.quantity * item.unit_price, currency)


def totals(d: InvoiceData) -> dict[str, Decimal]:
    """Each line is rounded, then discount comes off, then tax goes on."""
    subtotal = sum((line_total(i, d.currency) for i in d.items), Decimal(0))
    discount = _q(subtotal * d.discount_percent / 100, d.currency) + _q(d.discount_amount, d.currency)
    tax = _q((subtotal - discount) * d.tax_rate / 100, d.currency)
    return {"subtotal": subtotal, "discount": discount, "tax": tax, "total": subtotal - discount + tax}


def plain(v: Decimal) -> str:
    """1.500 -> 1.5, 10.0 -> 10."""
    s = f"{v:f}"
    return s.rstrip("0").rstrip(".") if "." in s else s


def money(v: Decimal, currency: str) -> str:
    places = 0 if currency in NO_CENTS else max(2, len(plain(v).partition(".")[2]))
    whole, _, cents = f"{abs(v):.{places}f}".partition(".")
    if currency == "INR" and len(whole) > 3:  # 1,50,000
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while head:
            groups.insert(0, head[-2:])
            head = head[:-2]
        whole = ",".join([*groups, tail])
    else:
        whole = f"{int(whole):,}"
    symbol = SYMBOLS.get(currency, f"{currency} ")
    return f"{'-' if v < 0 else ''}{symbol}{whole}{'.' + cents if cents else ''}"


def nice_date(d: date) -> str:
    return f"{d.day} {d:%B %Y}"


# ---------------------------------------------------------------- storage


def profile_row(db: Session, workspace_id: uuid.UUID, lock: bool = False) -> BillingProfile:
    db.execute(insert(BillingProfile).values(workspace_id=workspace_id, data={}, next_number=1, updated_at=utcnow()).on_conflict_do_nothing())
    q = select(BillingProfile).where(BillingProfile.workspace_id == workspace_id)
    return db.scalar(q.with_for_update().execution_options(populate_existing=True) if lock else q)


def get_profile(db: Session, workspace_id: uuid.UUID) -> Profile:
    row = db.get(BillingProfile, workspace_id)
    return Profile(**(row.data if row else {}))


def seller_from(p: Profile, member: Membership) -> Party:
    return Party(name=p.name or member.workspace.name, address=p.address, email=p.email, tax_id=p.tax_id)


def _copy(inv: Invoice, d: InvoiceData) -> None:
    inv.data = d.model_dump(mode="json")
    inv.customer_name, inv.currency = d.customer.name, d.currency
    inv.total, inv.issue_date, inv.due_date = totals(d)["total"], d.issue_date, d.due_date


def create(db: Session, member: Membership, d: InvoiceData) -> Invoice:
    """Take the next number and save a draft. The profile row is locked, so numbers never collide."""
    row = profile_row(db, member.workspace_id, lock=True)
    prefix = Profile(**row.data).prefix
    while True:
        number = f"{prefix}{row.next_number:04d}"
        row.next_number += 1
        if not db.scalar(select(Invoice.id).where(Invoice.workspace_id == member.workspace_id, Invoice.number == number)):
            break
    inv = Invoice(id=uuid.uuid4(), workspace_id=member.workspace_id, number=number, status="draft", created_by=member.user_id)
    _copy(inv, d)
    db.add(inv)
    activity.record(db, member.workspace_id, member.user_id, "created", "invoice", inv.id, f"created invoice {number} for {d.customer.name}")
    db.flush()
    return inv


def update(db: Session, inv: Invoice, d: InvoiceData) -> Invoice:
    if inv.status != "draft":
        raise Conflict(f"{inv.number} is marked {inv.status}. Only drafts can be changed.")
    _copy(inv, d)
    db.flush()
    return inv


def set_status(db: Session, inv: Invoice, status: str) -> Invoice:
    if status != inv.status:
        if status not in NEXT_STATUS[inv.status]:
            raise Conflict(f"An invoice marked {inv.status} can't become {status}.")
        inv.status = status
        db.flush()
    return inv


def duplicate(db: Session, member: Membership, inv: Invoice) -> Invoice:
    """A new draft with the same contents, dated today, with the same number of days to pay."""
    d = InvoiceData(**inv.data)
    today = date.today()
    return create(db, member, d.model_copy(update={"issue_date": today, "due_date": today + (d.due_date - d.issue_date)}))


def summary(db: Session, workspace_id: uuid.UUID) -> list[dict]:
    """What is owed, late and paid. One entry per currency: different currencies are never added together."""
    late = case((Invoice.due_date < date.today(), Invoice.total), else_=0)
    rows = db.execute(
        select(Invoice.currency, Invoice.status, func.sum(Invoice.total), func.sum(late), func.count())
        .where(Invoice.workspace_id == workspace_id, Invoice.status.in_(("sent", "paid"))).group_by(Invoice.currency, Invoice.status)
    ).all()
    by: dict[str, dict] = {}
    for currency, status, total, overdue, count in rows:
        c = by.setdefault(currency, {"currency": currency, "count": 0, "outstanding": Decimal(0), "overdue": Decimal(0), "paid": Decimal(0)})
        c["count"] += count
        if status == "paid":
            c["paid"] = total
        else:
            c["outstanding"], c["overdue"] = total, overdue
    out_ = sorted(by.values(), key=lambda c: (-c["count"], c["currency"]))
    return [{**c, **{k: money(Decimal(c[k]), c["currency"]) for k in ("outstanding", "overdue", "paid")}, "has_overdue": c["overdue"] > 0} for c in out_]


def previous_customer(db: Session, workspace_id: uuid.UUID, name: str) -> tuple[Party, str] | None:
    """The details used last time this customer was invoiced."""
    inv = db.scalar(select(Invoice).where(Invoice.workspace_id == workspace_id, func.lower(Invoice.customer_name) == name.strip().lower())
                    .order_by(Invoice.created_at.desc()).limit(1))
    return (Party(**inv.data["customer"]), inv.currency) if inv else None


def out(inv: Invoice, full: bool = True) -> dict:
    d = {
        "id": str(inv.id), "number": inv.number, "status": inv.status, "customer_name": inv.customer_name, "currency": inv.currency,
        "total": str(inv.total), "total_text": money(Decimal(inv.total), inv.currency),
        "issue_date": inv.issue_date.isoformat(), "due_date": inv.due_date.isoformat(),
        "overdue": inv.status == "sent" and inv.due_date < date.today(), "updated_at": inv.updated_at.isoformat(),
    }
    if full:
        data = InvoiceData(**inv.data)
        d |= {"data": inv.data, "totals": {k: money(v, data.currency) for k, v in totals(data).items()}, "next_status": list(NEXT_STATUS[inv.status])}
    return d


# ---------------------------------------------------------------- the printed page

CSS = """
body { font-size: 9.5pt; line-height: 1.45; }
td, th { padding: 0; border: 0; }
.kind { font-size: 30pt; line-height: 1; font-weight: bold; }
.label { font-size: 7.5pt; color: #777; }
.strong { font-size: 11pt; font-weight: bold; }
.right { text-align: right; }
.grey { color: #555; }
table { margin: 0; }
.items { margin-top: 26pt; }
.items th { font-size: 7.5pt; color: #777; font-weight: normal; border-bottom: 1pt solid #1c1c1c; padding: 0 0 6pt 16pt; }
.items .first { padding-left: 0; }
.items td { border-bottom: 0.5pt solid #d5d4d0; padding: 8pt 0 8pt 16pt; }
.sums { margin-top: 10pt; }
.sums td { padding: 3pt 0; }
.sums .name { padding-left: 260pt; }
.sums .total td { font-size: 14pt; font-weight: bold; padding-top: 9pt; }
.foot { margin-top: 26pt; }
.foot .label { margin: 10pt 0 0; }
"""


def _lines(text: str) -> str:
    return "<br/>".join(escape(line) for line in text.strip().splitlines())


def _whole(text: str) -> str:
    """Keep a short line in one piece: the layout engine squeezes columns that could wrap."""
    return escape(text).replace(" ", "\u00a0") if len(text) <= 42 else escape(text)


def _party(p: Party, tax_word: str) -> str:
    parts = [f'<span class="strong">{_whole(p.name)}</span>']
    if p.address.strip():
        parts += [_whole(line) for line in p.address.strip().splitlines()]
    if p.email:
        parts.append(escape(p.email))
    if p.tax_id:
        parts.append(_whole(f"{tax_word} {p.tax_id}"))
    return "<br/>".join(parts)


def _logo_tag(png: bytes) -> str:
    """The logo at the top left, at most 46 points high and 170 wide."""
    w, h = struct.unpack(">II", png[16:24])
    scale = min(46 / h, 170 / w)
    return f'<p style="margin:0 0 20pt"><img src="logo.png" width="{w * scale:.0f}" height="{h * scale:.0f}"/></p>'


def to_html(number: str, status: str, d: InvoiceData, logo: bytes | None = None) -> str:
    t, cur = totals(d), d.currency
    tax_word = "GSTIN" if "GST" in d.tax_label.upper() and cur == "INR" else "Tax ID"
    rows = "".join(
        f'<tr><td class="first">{_lines(i.description)}</td><td class="right">{_whole(f"{plain(i.quantity)} {i.unit}".strip())}</td>'
        f'<td class="right">{money(i.unit_price, cur)}</td><td class="right">{money(line_total(i, cur), cur)}</td></tr>'
        for i in d.items
    )
    sums = [("Subtotal", money(t["subtotal"], cur), "")]
    if t["discount"]:
        sums.append((f"Discount{f' ({plain(d.discount_percent)}%)' if d.discount_percent and not d.discount_amount else ''}", money(-t["discount"], cur), ""))
    if d.tax_rate:
        sums.append((f"{escape(d.tax_label)} ({plain(d.tax_rate)}%)", money(t["tax"], cur), ""))
    if len(sums) == 1:
        sums = []
    sums.append(("Paid" if status == "paid" else "Total due", money(t["total"], cur), "total"))
    sums_html = "".join(f'<tr class="{c}"><td class="name">{a}</td><td class="right">{b}</td></tr>' for a, b, c in sums)
    foot = "".join(
        f'<p class="label">{label}</p><p>{_lines(text)}</p>'
        for label, text in (("PAYMENT DETAILS", d.payment_details), ("NOTES", d.notes)) if text.strip()
    )
    mark = {"draft": "DRAFT", "paid": "PAID", "void": "VOID"}.get(status, "")
    return f"""{_logo_tag(logo) if logo else ""}
<table><tr>
  <td><span class="kind">Invoice</span><br/><span class="grey">{_whole(f"{number} · {mark}" if mark else number)}</span></td>
  <td class="right">{_party(d.seller, tax_word)}</td>
</tr></table>
<table style="margin-top:34pt"><tr>
  <td><span class="label">BILLED\u00a0TO</span><br/>{_party(d.customer, tax_word)}</td>
  <td class="right"><span class="label">INVOICE DATE</span><br/>{nice_date(d.issue_date)}<br/><br/><span class="label">DUE</span><br/>{nice_date(d.due_date)}</td>
</tr></table>
<table class="items"><tr><th class="first">DESCRIPTION</th><th class="right">QUANTITY</th><th class="right">PRICE</th><th class="right">AMOUNT</th></tr>{rows}</table>
<table class="sums">{sums_html}</table>
<div class="foot">{foot}</div>"""


def to_pdf(inv: Invoice) -> bytes:
    d = InvoiceData(**inv.data)
    logo = business.logo(object_session(inv), inv.workspace_id)
    return pdf.render(to_html(inv.number, inv.status, d, logo), title=f"Invoice {inv.number}", css=CSS, pictures={"logo.png": logo} if logo else None)


def build(member: Membership, profile: Profile, found: dict) -> InvoiceData:
    """Turn what was read from a request into a complete invoice, using the workspace's defaults."""
    issue = found.get("issue_date") or date.today()
    values = {
        "seller": seller_from(profile, member), "currency": profile.currency, "tax_label": profile.tax_label, "tax_rate": profile.tax_rate,
        "payment_details": profile.payment_details, "due_date": issue + timedelta(days=profile.terms_days),
        **{k: v for k, v in found.items() if v is not None}, "issue_date": issue,
    }
    return validated(values)


def validated(values: dict) -> InvoiceData:
    from pydantic import ValidationError

    try:
        return InvoiceData(**values)
    except ValidationError as exc:
        e = exc.errors()[0]
        where = " ".join(str(x) for x in e["loc"] if not isinstance(x, int)).replace("_", " ")
        message = e["msg"].removeprefix("Value error, ")
        raise AppError(message if e["type"] == "value_error" else f"Check the {where or 'invoice'}: {message[0].lower()}{message[1:]}.") from exc
