import uuid

from sqlalchemy.orm import Session

from app.models import Activity


def record(
    db: Session,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID | None,
    verb: str,
    object_type: str,
    object_id: uuid.UUID | None,
    summary: str,
) -> None:
    db.add(
        Activity(
            workspace_id=workspace_id,
            actor_id=actor_id,
            verb=verb,
            object_type=object_type,
            object_id=object_id,
            summary=summary[:500],
        )
    )
