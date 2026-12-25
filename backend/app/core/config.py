"""Application settings, loaded from environment variables (prefix-free) or a .env file."""

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


# Set by Vercel at build and run time. Serverless functions freeze once a response is sent and
# serve over HTTPS only, which changes a few defaults below.
ON_VERCEL = bool(os.environ.get("VERCEL"))


def _vercel_public_url() -> str:
    host = os.environ.get("VERCEL_PROJECT_PRODUCTION_URL") if ON_VERCEL else ""
    return f"https://{host}" if host else ""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "MODAI"
    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg://modai@localhost:5432/modai"  # password via PGPASSWORD or the URL

    # Upgrade the database when the app starts. Off elsewhere: the container runs alembic itself.
    auto_migrate: bool = ON_VERCEL

    # Sessions / security
    session_cookie_name: str = "modai_session"
    session_ttl_hours: int = 24 * 14
    cookie_secure: bool = ON_VERCEL
    cors_origins: list[str] = ["http://localhost:3000"]
    csrf_header: str = "x-requested-with"
    # Signs short-lived values such as the SSO login state. install.sh generates one; without it a
    # random value is used per process (SSO logins then only work with a single API process).
    secret_key: str = ""
    # The address users open, e.g. https://modai.campus.local. Used for SSO redirect URLs.
    public_url: str = Field(default_factory=_vercel_public_url)

    # Campus single sign-on (OpenID Connect): Keycloak, AD FS, Entra ID, Shibboleth via a broker, ...
    oidc_issuer: str = ""                 # expected "iss", e.g. https://sso.campus.local/realms/campus
    oidc_discovery_url: str = ""          # defaults to <issuer>/.well-known/openid-configuration
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    oidc_scopes: str = "openid email profile"
    oidc_display_name: str = "Campus SSO"
    oidc_groups_claim: str = "groups"     # claim holding the user's groups or roles
    # Map IdP groups to campus roles, e.g. {"students": "student", "academic-staff": "faculty"}
    oidc_role_map: dict[str, str] = {}
    oidc_admin_groups: list[str] = []     # members become IT administrators
    oidc_auditor_groups: list[str] = []   # members can read the audit log
    oidc_org_unit_claim: str = ""         # claim matched against org unit codes, e.g. "department"

    # Storage: "local" directory, or "s3" for an S3-compatible store on campus (MinIO by default)
    # "database" keeps files in Postgres. Vercel has no disk, so it is the default there.
    storage_backend: Literal["local", "s3", "database"] = "database" if ON_VERCEL else "local"
    storage_dir: Path = Path("./storage")
    s3_endpoint: str = ""
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_bucket: str = "modai"
    s3_region: str = "us-east-1"
    max_upload_mb: int = 4 if ON_VERCEL else 50  # Vercel refuses requests over 4.5 MB

    # Background tasks: "thread" (in-process), "rq" (Redis queue), "sync" (inline; tests)
    # "thread" work would be frozen with the function on Vercel, so jobs run inside the request there.
    task_backend: Literal["thread", "rq", "sync"] = "sync" if ON_VERCEL else "thread"
    redis_url: str = "redis://localhost:6379/0"

    # Embeddings: "hash" is a local, deterministic embedder that needs no network.
    clamav_host: str = ""  # set to enable antivirus scanning of uploads (compose profile "antivirus")
    clamav_port: int = 3310
    embedding_provider: Literal["hash", "openai_compatible"] = "hash"
    embedding_dim: int = 384
    embedding_base_url: str = ""
    embedding_model: str = ""
    embedding_api_key: str = ""

    # LLM: "anthropic", "modai" (OpenAI-compatible endpoint for the existing MODAI runtime),
    # "local" (no model: extractive answers built from retrieved passages), or "auto".
    llm_provider: Literal["auto", "anthropic", "modai", "local"] = "auto"
    # On-prem default: documents and questions never leave the institution. The operator must opt in
    # before any external AI provider (e.g. Anthropic) is used, even if a key is present.
    allow_external_ai: bool = False
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-5"
    anthropic_effort: Literal["low", "medium", "high", "xhigh", "max"] = "medium"
    anthropic_refusal_fallbacks: bool = True
    modai_base_url: str = ""
    modai_model: str = "modai"
    modai_api_key: str = ""
    llm_max_tokens: int = 16000
    llm_timeout_seconds: int = 300

    # Retrieval
    chunk_size: int = 1200
    chunk_overlap: int = 200
    retrieval_k: int = 8

    @field_validator("database_url")
    @classmethod
    def _use_psycopg(cls, url: str) -> str:
        """Accept the postgres:// and postgresql:// forms that database hosts hand out."""
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
