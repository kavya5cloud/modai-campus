import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import serializers as S
from app.core.db import get_db
from app.core.errors import AppError, NotFound
from app.deps import workspace_member
from app.models import Membership, Workflow, WorkflowRun
from app.services import activity, tasks
from app.services.permissions import require_role
from app.services.workflows import STEP_TYPES, validate_steps

router = APIRouter(prefix="/api/workspaces/{workspace_id}/workflows", tags=["workflows"])


class WorkflowIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    inputs: list[dict] = []
    steps: list[dict]


class RunIn(BaseModel):
    inputs: dict = {}


def _workflow(db: Session, member: Membership, wid: uuid.UUID) -> Workflow:
    w = db.get(Workflow, wid)
    if not w or w.workspace_id != member.workspace_id:
        raise NotFound("Workflow not found.")
    return w


@router.get("")
def list_workflows(member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    rows = db.scalars(select(Workflow).where(Workflow.workspace_id == member.workspace_id).order_by(Workflow.builtin_key.is_(None), Workflow.created_at)).all()
    return {"workflows": [S.workflow(w) for w in rows], "step_types": list(STEP_TYPES)}


@router.post("", status_code=201)
def create_workflow(body: WorkflowIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    validate_steps(body.steps)
    w = Workflow(workspace_id=member.workspace_id, created_by=member.user_id, **body.model_dump())
    db.add(w)
    db.commit()
    return S.workflow(w)


@router.get("/runs")
def list_runs(limit: int = Query(50, le=200), member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    rows = db.execute(
        select(WorkflowRun, Workflow.name).join(Workflow, Workflow.id == WorkflowRun.workflow_id)
        .where(WorkflowRun.workspace_id == member.workspace_id, WorkflowRun.user_id == member.user_id)
        .order_by(WorkflowRun.created_at.desc()).limit(limit)
    ).all()
    return [S.run(r, n) for r, n in rows]


@router.get("/runs/{run_id}")
def get_run(run_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    r = db.get(WorkflowRun, run_id)
    # Runs may contain content from private documents, so they are visible to the runner only.
    if not r or r.workspace_id != member.workspace_id or r.user_id != member.user_id:
        raise NotFound("Run not found.")
    return S.run(r, db.get(Workflow, r.workflow_id).name)


@router.get("/{workflow_id}")
def get_workflow(workflow_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    return S.workflow(_workflow(db, member, workflow_id))


@router.put("/{workflow_id}")
def update_workflow(workflow_id: uuid.UUID, body: WorkflowIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    w = _workflow(db, member, workflow_id)
    validate_steps(body.steps)
    w.name, w.description, w.inputs, w.steps = body.name, body.description, body.inputs, body.steps
    w.updated_at = datetime.now(timezone.utc)
    db.commit()
    return S.workflow(w)


@router.delete("/{workflow_id}", status_code=204)
def delete_workflow(workflow_id: uuid.UUID, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    db.delete(_workflow(db, member, workflow_id))
    db.commit()


@router.post("/{workflow_id}/runs", status_code=202)
def start_run(workflow_id: uuid.UUID, body: RunIn, member: Membership = Depends(workspace_member), db: Session = Depends(get_db)):
    require_role(member, "editor")
    w = _workflow(db, member, workflow_id)
    for spec in w.inputs:
        if spec.get("required") and not body.inputs.get(spec["name"]):
            raise AppError(f"“{spec.get('label') or spec['name']}” is required.")
    r = WorkflowRun(workflow_id=w.id, workspace_id=member.workspace_id, user_id=member.user_id, inputs=body.inputs, status="queued")
    db.add(r)
    db.flush()
    activity.record(db, member.workspace_id, member.user_id, "ran", "workflow", w.id, f"ran the workflow “{w.name}”")
    db.commit()
    tasks.enqueue("app.services.workflows.execute_run", str(r.id))
    db.refresh(r)
    return S.run(r, w.name)
