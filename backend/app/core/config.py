"""Application settings, loaded from environment variables (prefix-free) or a .env file."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "MODAI"
    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg://modai:modai@localhost:5432/modai"

    # Sessions / security
    session_cookie_name: str = "modai_session"
    session_ttl_hours: int = 24 * 14
    cookie_secure: bool = False
    cors_origins: list[str] = ["http://localhost:3000"]
    csrf_header: str = "x-requested-with"

    # Storage: "local" directory, or "s3" for an S3-compatible store on campus (MinIO by default)
    storage_backend: Literal["local", "s3"] = "local"
    storage_dir: Path = Path("./storage")
    s3_endpoint: str = ""
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_bucket: str = "modai"
    s3_region: str = "us-east-1"
    max_upload_mb: int = 50

    # Background tasks: "thread" (in-process), "rq" (Redis queue), "sync" (inline; tests)
    task_backend: Literal["thread", "rq", "sync"] = "thread"
    redis_url: str = "redis://localhost:6379/0"

    # Embeddings: "hash" is a local, deterministic embedder that needs no network.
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


@lru_cache
def get_settings() -> Settings:
    return Settings()
