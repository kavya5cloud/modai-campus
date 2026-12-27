"""Email through the organisation's own mail server (SMTP), set up in the admin console.

The password is encrypted with SECRET_KEY before it is stored and never sent back to a browser. By default
only administrators can send, because anyone who can send speaks with the organisation's address.
"""

import logging
import smtplib
import ssl
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from cryptography.fernet import InvalidToken
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError, Forbidden
from app.models import AuditEvent, PlatformSetting, User
from app.services import ai_connection

log = logging.getLogger("modai.email")
KEY = "_email"
DAILY_LIMIT = 100
SENT = ("invoice.emailed", "invite.emailed")


def stored(db: Session) -> dict | None:
    row = db.scalar(select(PlatformSetting).where(PlatformSetting.key == KEY))
    return dict(row.value) if row else None


def seal(password: str) -> str:
    return ai_connection._fernet().encrypt(password.encode()).decode() if password else ""


def unseal(conn: dict) -> str:
    try:
        return ai_connection._fernet().decrypt(conn["password"].encode()).decode() if conn.get("password") else ""
    except InvalidToken:
        raise AppError("The saved email password can't be read, because SECRET_KEY has changed. Enter it again under Administration, Email.") from None


def save(db: Session, conn: dict, actor_id) -> None:
    row = db.get(PlatformSetting, KEY)
    if row:
        row.value, row.updated_by = conn, actor_id
    else:
        db.add(PlatformSetting(key=KEY, value=conn, updated_by=actor_id))
    db.flush()


def can_send(db: Session, user: User, conn: dict | None = None) -> bool:
    conn = conn or stored(db)
    return bool(conn) and (conn.get("everyone") is True or user.admin_role == "it_admin")


def ready_for(db: Session, user: User, count: int = 1) -> dict:
    """The connection, once this person may send `count` more messages with it."""
    conn = stored(db)
    if not conn:
        raise AppError("Email isn't set up yet. An administrator can add your mail server under Administration, Email.", code="email_off")
    if not can_send(db, user, conn):
        raise Forbidden("Only administrators can send email from modAI. They can change that under Administration, Email.")
    since = datetime.now(timezone.utc) - timedelta(days=1)
    db.scalar(select(User.id).where(User.id == user.id).with_for_update())  # two requests can't both take the last place
    used = db.scalar(select(func.count()).where(AuditEvent.actor_id == user.id, AuditEvent.action.in_(SENT), AuditEvent.created_at > since)) or 0
    if used + count > DAILY_LIMIT:
        raise AppError(f"You can send {DAILY_LIMIT} emails a day. Try again tomorrow.", status_code=429, code="email_limit")
    return conn


def _line(text: str) -> str:
    return " ".join(text.split())


def send(conn: dict, *, to: str, subject: str, body: str, sender_name: str = "", reply_to: str = "", attachment: tuple[str, bytes] | None = None) -> None:
    msg = EmailMessage()
    msg["From"] = formataddr((_line(sender_name) or conn["from_name"], conn["from_address"]))
    msg["To"] = to
    msg["Subject"] = _line(subject)
    msg["Message-ID"] = make_msgid(domain=conn["from_address"].rsplit("@", 1)[1])
    msg["Date"] = datetime.now(timezone.utc)
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(body)
    if attachment:
        msg.add_attachment(attachment[1], maintype="application", subtype="pdf", filename=attachment[0])
    password = unseal(conn)
    try:
        tls = ssl.create_default_context()
        if conn["security"] == "tls":
            server = smtplib.SMTP_SSL(conn["host"], conn["port"], timeout=20, context=tls)
        else:
            server = smtplib.SMTP(conn["host"], conn["port"], timeout=20)
        with server:
            if conn["security"] == "starttls":
                server.starttls(context=tls)
            if conn["username"]:
                server.login(conn["username"], password)
            server.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        raise AppError("The mail server rejected the username or password. Gmail and Outlook need an app password.", code="email_failed") from exc
    except smtplib.SMTPRecipientsRefused as exc:
        raise AppError(f"The mail server refused to deliver to {to}.", code="email_failed") from exc
    except smtplib.SMTPSenderRefused as exc:
        raise AppError(f"The mail server won't send from {conn['from_address']}.", code="email_failed") from exc
    except ssl.SSLError as exc:
        raise AppError("Could not make a secure connection to the mail server. Check the port, the security setting and the server's certificate.", code="email_failed") from exc
    except (smtplib.SMTPException, OSError) as exc:
        log.warning("email failed: %s", type(exc).__name__)
        raise AppError("Could not send through the mail server. Check its address, port and security setting.", code="email_failed") from exc
