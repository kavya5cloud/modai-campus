"""The welcome set-up: what the business is, and its logo."""

import hashlib
from typing import Literal

from fastapi import APIRouter, Depends, File, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import AppError, NotFound
from app.deps import workspace_member
from app.models import BusinessProfile, Document, Membership, Source
from app.services import audit, business, filecheck
from app.services.permissions import require_role

router = APIRouter(prefix="/api/workspaces/{workspace_id}/business", tags=["business"])


def _out(db: Session, member: Membership) -> dict:
    wid = member.workspace_id
    r = db.get(BusinessProfile, wid)
    empty = db.scalar(select(Document.id).where(Document.workspace_id == wid).limit(1)) is None and db.scalar(select(Source.id).where(Source.workspace_id == wid).limit(1)) is None
    blank = {k: "" for k in business.Business.model_fields}
    return {
        **blank, **(r.data if r else {}), "workspace_id": str(wid), "status": r.status if r else "new", "empty": empty,
        "logo": f"/api/workspaces/{wid}/business/logo?v={r.logo_version}" if r and r.logo_version else None,
    }


@router.get("")
def get_business(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    return _out(db, member)


class BusinessIn(business.Business):
    status: Literal["started", "done"] = "started"


@router.put("")
def put_business(body: BusinessIn, request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    b = business.Business(**body.model_dump(exclude={"status"}))
    r = business.row(db, member.workspace_id, lock=True)
    r.data = b.model_dump()
    if r.status != "done":
        r.status = body.status
    audit.record(db, "business.updated", actor=member.user, target_type="workspace", target_id=member.workspace_id, workspace_id=member.workspace_id, request=request)
    db.commit()
    business.write_page(db, member, r, b)
    return _out(db, member)


@router.post("/skip")
def skip(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    r = business.row(db, member.workspace_id, lock=True)
    if r.status != "done":
        r.status = "skipped"
    db.commit()
    return _out(db, member)


@router.put("/logo")
def put_logo(request: Request, file: UploadFile = File(...), member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    data = file.file.read(business.MAX_LOGO_BYTES + 1)
    if len(data) > business.MAX_LOGO_BYTES:
        raise AppError("The logo is larger than 3 MB.", code="too_large", status_code=413)
    filecheck.scan("Logo", data)
    png = business.clean_logo(data)
    r = business.row(db, member.workspace_id, lock=True)
    r.logo, r.logo_version = png, hashlib.sha256(png).hexdigest()[:16]
    audit.record(db, "business.logo_updated", actor=member.user, target_type="workspace", target_id=member.workspace_id, workspace_id=member.workspace_id, request=request)
    db.commit()
    return _out(db, member)


@router.delete("/logo")
def delete_logo(request: Request, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "admin")
    r = business.row(db, member.workspace_id, lock=True)
    r.logo, r.logo_version = None, None
    audit.record(db, "business.logo_removed", actor=member.user, target_type="workspace", target_id=member.workspace_id, workspace_id=member.workspace_id, request=request)
    db.commit()
    return _out(db, member)


@router.get("/logo")
def get_logo(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    data = business.logo(db, member.workspace_id)
    if not data:
        raise NotFound("There is no logo yet.")
    # The address changes with the picture, so a browser may keep it.
    return Response(data, media_type="image/png", headers={"Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"})
