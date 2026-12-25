"""File storage. Keys are server-generated (workspace/uuid), never derived from user filenames.

Three backends, chosen by STORAGE_BACKEND:
- "local": a directory on disk (development, single-node tests).
- "database": rows in Postgres. For hosts without a disk, such as Vercel; suits small files.
- "s3": any S3-compatible object store on campus (MinIO by default; Ceph RGW, SeaweedFS and others work too).
"""

import uuid
from functools import lru_cache
from pathlib import Path

from sqlalchemy import delete as delete_rows
from sqlalchemy import select

from app.core.config import ON_VERCEL, get_settings
from app.core.db import session_scope
from app.models import FileBlob


class LocalStore:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if self.root not in path.parents:
            raise ValueError("Invalid storage key")
        return path

    def put(self, key: str, data: bytes) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def get(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def delete(self, key: str) -> None:
        path = self._path(key)
        if path.exists():
            path.unlink()

    def check(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)


class S3Store:
    def __init__(self, endpoint: str, access_key: str, secret_key: str, bucket: str, region: str) -> None:
        import boto3
        from botocore.config import Config

        self.bucket = bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=endpoint or None,
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            region_name=region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}, retries={"max_attempts": 3}),
        )
        self._ready = False

    def _ensure_bucket(self) -> None:
        if self._ready:
            return
        from botocore.exceptions import ClientError

        try:
            self.client.head_bucket(Bucket=self.bucket)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") not in ("404", "NoSuchBucket", "NotFound"):
                raise
            self.client.create_bucket(Bucket=self.bucket)
        self._ready = True

    def put(self, key: str, data: bytes) -> None:
        self._ensure_bucket()
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data)

    def get(self, key: str) -> bytes:
        self._ensure_bucket()
        return self.client.get_object(Bucket=self.bucket, Key=key)["Body"].read()

    def delete(self, key: str) -> None:
        self._ensure_bucket()
        self.client.delete_object(Bucket=self.bucket, Key=key)

    def check(self) -> None:
        self._ensure_bucket()


class DatabaseStore:
    def put(self, key: str, data: bytes) -> None:
        with session_scope() as db:
            db.add(FileBlob(key=key, data=data))

    def get(self, key: str) -> bytes:
        with session_scope() as db:
            row = db.get(FileBlob, key)
            if row is None:
                raise FileNotFoundError(key)
            return row.data

    def delete(self, key: str) -> None:
        with session_scope() as db:
            db.execute(delete_rows(FileBlob).where(FileBlob.key == key))

    def check(self) -> None:
        with session_scope() as db:
            db.scalar(select(FileBlob.key).limit(1))


@lru_cache
def get_store() -> LocalStore | S3Store | DatabaseStore:
    s = get_settings()
    if s.storage_backend == "database" or (ON_VERCEL and s.storage_backend == "local"):  # no disk there
        return DatabaseStore()
    if s.storage_backend == "s3":
        return S3Store(s.s3_endpoint, s.s3_access_key, s.s3_secret_key, s.s3_bucket, s.s3_region)
    return LocalStore(s.storage_dir)


def save(workspace_id: uuid.UUID, data: bytes) -> str:
    key = f"{workspace_id}/{uuid.uuid4().hex}"
    get_store().put(key, data)
    return key


def load(key: str) -> bytes:
    return get_store().get(key)


def delete(key: str) -> None:
    get_store().delete(key)
