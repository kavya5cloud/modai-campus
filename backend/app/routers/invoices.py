import csv
import io
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field, TypeAdapter, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError, Conflict, NotFound
from app.deps import workspace_member
from app.models import Invoice, Membership
from app.services import audit, invoices, mailer, pdf
from app.services.permissions import require_role

_EMAIL = TypeAdapter(CampusEmail)
router = APIRouter(prefix="/api/workspaces/{workspace_id}/invoices", tags=["invoices"])


def _invoice(db: Session, member: Membership, invoice_id: uuid.UUID) -> Invoice:
    inv = db.get(Invoice, invoice_id)
    if not inv or inv.workspace_id != member.workspace_id:
        raise NotFound("Invoice not found.")
    return inv


def _pdf(inv: Invoice) -> bytes:
    try:
        return invoices.to_pdf(inv)
    except pdf.PDFError as exc:
        raise AppError(str(exc)) from exc


@router.get("")
def list_invoices(status: Literal["draft", "sent", "paid", "void"] | None = None, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    q = select(Invoice).where(Invoice.workspace_id == member.workspace_id)
    if status:
        q = q.where(Invoice.status == status)
    return [invoices.out(i, full=False) for i in db.scalars(q.order_by(Invoice.created_at.desc()).limit(500)).all()]


@router.get("/profile")
def get_profile(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    p = invoices.get_profile(db, member.workspace_id)
    return {**p.model_dump(mode="json"), "workspace_name": member.workspace.name}


@router.put("/profile")
def put_profile(body: invoices.Profile, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    # Bank details go here, so this needs more than the editor role.
    require_role(member, "admin")
    row = invoices.profile_row(db, member.workspace_id, lock=True)
    row.data = body.model_dump(mode="json")
    audit.record(db, "invoice.profile_updated", actor=member.user, target_type="workspace", target_id=member.workspace_id,
                 workspace_id=member.workspace_id, request=request)
    db.commit()
    return body.model_dump(mode="json")


@router.get("/summary")
def get_summary(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    return invoices.summary(db, member.workspace_id)


def _cell(v: str) -> str:
    """Spreadsheets run cells that start with these characters as formulas."""
    return "'" + v if v[:1] in ("=", "+", "-", "@", "\t", "\r") else v


@router.get("/export.csv")
def export_csv(request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Number", "Status", "Customer", "Customer tax number", "Issued", "Due", "Currency", "Subtotal", "Discount", "Tax", "Total"])
    for i in db.scalars(select(Invoice).where(Invoice.workspace_id == member.workspace_id).order_by(Invoice.created_at)):
        d = invoices.InvoiceData(**i.data)
        t = invoices.totals(d)
        w.writerow([_cell(i.number), i.status, _cell(i.customer_name), _cell(d.customer.tax_id), i.issue_date, i.due_date, i.currency, t["subtotal"], t["discount"], t["tax"], t["total"]])
    audit.record(db, "invoice.exported", actor=member.user, target_type="workspace", target_id=member.workspace_id, workspace_id=member.workspace_id, request=request)
    db.commit()
    # The byte order mark makes Excel read names in any script correctly.
    return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="invoices.csv"'})


@router.post("", status_code=201)
def create_invoice(body: invoices.InvoiceData, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    inv = invoices.create(db, member, body)
    audit.record(db, "invoice.created", actor=member.user, target_type="invoice", target_id=inv.id, workspace_id=inv.workspace_id, request=request)
    db.commit()
    return invoices.out(inv)


@router.get("/{invoice_id}")
def get_invoice(invoice_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    return invoices.out(_invoice(db, member, invoice_id))


@router.put("/{invoice_id}")
def update_invoice(invoice_id: uuid.UUID, body: invoices.InvoiceData, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    inv = invoices.update(db, _invoice(db, member, invoice_id), body)
    db.commit()
    return invoices.out(inv)


@router.post("/{invoice_id}/duplicate", status_code=201)
def duplicate_invoice(invoice_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    inv = invoices.duplicate(db, member, _invoice(db, member, invoice_id))
    audit.record(db, "invoice.created", actor=member.user, target_type="invoice", target_id=inv.id, workspace_id=inv.workspace_id, request=request)
    db.commit()
    return invoices.out(inv)


class StatusIn(BaseModel):
    status: Literal["draft", "sent", "paid", "void"]


@router.post("/{invoice_id}/status")
def change_status(invoice_id: uuid.UUID, body: StatusIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    inv = _invoice(db, member, invoice_id)
    before = inv.status
    invoices.set_status(db, inv, body.status)
    audit.record(db, "invoice.status_changed", actor=member.user, target_type="invoice", target_id=inv.id, workspace_id=inv.workspace_id,
                 request=request, details={"from": before, "to": inv.status})
    db.commit()
    return invoices.out(inv)


class EmailIn(BaseModel):
    to: CampusEmail
    subject: str = Field(min_length=1, max_length=200)
    message: str = Field(min_length=1, max_length=5000)


@router.post("/{invoice_id}/email")
def email_invoice(invoice_id: uuid.UUID, body: EmailIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """Send the PDF to a customer. A draft becomes sent, but only if the mail server accepts the message."""
    require_role(member, "editor")
    conn = mailer.ready_for(db, member.user)
    inv = _invoice(db, member, invoice_id)
    if inv.status == "void":
        raise Conflict("This invoice is void, so it can't be sent.")
    if inv.status == "draft":
        invoices.set_status(db, inv, "sent")
    seller = invoices.InvoiceData(**inv.data).seller
    try:
        reply_to = _EMAIL.validate_python(seller.email or member.user.email)
    except ValidationError:
        reply_to = member.user.email
    mailer.send(conn, to=body.to, subject=body.subject, body=body.message, sender_name=seller.name or member.workspace.name,
                reply_to=reply_to, attachment=(f"{inv.number}.pdf", _pdf(inv)))
    audit.record(db, "invoice.emailed", actor=member.user, target_type="invoice", target_id=inv.id, workspace_id=inv.workspace_id,
                 request=request, details={"number": inv.number, "to": body.to})
    db.commit()
    return invoices.out(inv)


@router.delete("/{invoice_id}", status_code=204)
def delete_invoice(invoice_id: uuid.UUID, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    inv = _invoice(db, member, invoice_id)
    if inv.status != "draft":
        raise Conflict("Only drafts can be deleted. Mark this one void instead, so the record stays.")
    audit.record(db, "invoice.deleted", actor=member.user, target_type="invoice", target_id=inv.id, workspace_id=inv.workspace_id,
                 request=request, details={"number": inv.number})
    db.delete(inv)
    db.commit()


@router.get("/{invoice_id}/pdf")
def invoice_pdf(invoice_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    inv = _invoice(db, member, invoice_id)
    return Response(_pdf(inv), media_type="application/pdf", headers=pdf.headers(inv.number))


@router.get("/{invoice_id}/preview.png")
def invoice_preview(invoice_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    """The first page exactly as it prints."""
    return Response(pdf.first_page_png(_pdf(_invoice(db, member, invoice_id))), media_type="image/png", headers={"Cache-Control": "private, no-store"})
