"""Local file storage. Keys are server-generated (workspace/uuid), never derived from user filenames."""

import uuid
from pathlib import Path

from app.core.config import get_settings


def _root() -> Path:
    root = get_settings().storage_dir.resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def _path(key: str) -> Path:
    path = (_root() / key).resolve()
    if _root() not in path.parents:
        raise ValueError("Invalid storage key")
    return path


def save(workspace_id: uuid.UUID, data: bytes) -> str:
    key = f"{workspace_id}/{uuid.uuid4().hex}"
    path = _path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return key


def load(key: str) -> bytes:
    return _path(key).read_bytes()


def delete(key: str) -> None:
    path = _path(key)
    if path.exists():
        path.unlink()
