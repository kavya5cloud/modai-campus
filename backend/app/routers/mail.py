"""Setting up email (administrators), and whether the signed-in person can send it."""

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.emails import CampusEmail
from app.core.errors import AppError
from app.deps import current_user, it_admin
from app.models import PlatformSetting, User
from app.services import ai_connection, audit, mailer

router = APIRouter(tags=["email"])
ADMIN = "/api/admin/email"


@router.get("/api/email")
def status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    conn = mailer.stored(db)
    return {"set_up": bool(conn), "can_send": mailer.can_send(db, user, conn)}


class EmailIn(BaseModel):
    host: str = Field(min_length=1, max_length=253, pattern=r"^[A-Za-z0-9.\-:\[\]]+$")
    port: int = Field(ge=1, le=65535)
    security: Literal["tls", "starttls", "none"]
    username: str = Field(default="", max_length=320)
    password: str = Field(default="", max_length=1000)
    from_address: CampusEmail
    from_name: str = Field(default="modAI", max_length=100)
    everyone: bool = False


def _out(db: Session) -> dict:
    c = mailer.stored(db)
    return {"email": {**{k: v for k, v in c.items() if k != "password"}, "has_password": bool(c["password"])} if c else None}


@router.get(ADMIN)
def get_email(admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    return _out(db)


@router.put(ADMIN)
def put_email(body: EmailIn, request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    """Send the administrator a test message, and only save settings that work."""
    before = mailer.stored(db)
    conn = body.model_dump()
    conn["host"] = body.host.lower()
    if body.password:
        conn["password"] = mailer.seal(body.password)
    elif body.username and before and all(before[k] == conn[k] for k in ("host", "port", "security", "username")):
        conn["password"] = before["password"]  # only ever reused for the server and account it was entered for
    if body.security == "none" and body.username and not ai_connection.is_private(f"smtp://{conn['host']}"):
        raise AppError("Choose TLS or STARTTLS, so the password is encrypted on the way.")
    mailer.send(conn, to=admin.email, subject="modAI can send email", body="This is a test. Invoices and invitations from modAI will come from this address.\n")
    mailer.save(db, conn, admin.id)
    audit.record(db, "admin.email_connected", actor=admin, request=request,
                 details={"server": conn["host"], "from": conn["from_address"], "everyone": body.everyone})
    db.commit()
    return {**_out(db), "tested": admin.email}


@router.delete(ADMIN)
def delete_email(request: Request, admin: User = Depends(it_admin), db: Session = Depends(get_db)):
    if row := db.get(PlatformSetting, mailer.KEY):
        db.delete(row)
        audit.record(db, "admin.email_disconnected", actor=admin, request=request)
    db.commit()
    return _out(db)
