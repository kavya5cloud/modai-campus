"""Password hashing (scrypt, stdlib) and opaque session tokens."""

import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque
from threading import Lock

_SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 64}


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt_hex, digest_hex = stored.split("$")
    except ValueError:
        return False
    if scheme != "scrypt":
        return False
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), **_SCRYPT)
    return hmac.compare_digest(digest.hex(), digest_hex)


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    # Tokens are high-entropy, so a fast hash is sufficient; only the hash is stored.
    return hashlib.sha256(token.encode()).hexdigest()


class RateLimiter:
    """Small in-memory sliding-window limiter (per process). Use a shared store in multi-node deployments."""

    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] > self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                return False
            hits.append(now)
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


class RedisRateLimiter:
    """Fixed-window limiter shared by every API process and server, through Redis."""

    def __init__(self, url: str, limit: int, window_seconds: int, prefix: str) -> None:
        import redis

        self.redis = redis.Redis.from_url(url, socket_timeout=2)
        self.limit, self.window, self.prefix = limit, window_seconds, prefix
        self._fallback = RateLimiter(limit, window_seconds)

    def allow(self, key: str) -> bool:
        bucket = f"{self.prefix}:{key}:{int(time.time() // self.window)}"
        try:
            pipe = self.redis.pipeline()
            pipe.incr(bucket)
            pipe.expire(bucket, self.window + 5)
            count = pipe.execute()[0]
            return int(count) <= self.limit
        except Exception:  # noqa: BLE001 - Redis down: keep limiting, per process
            return self._fallback.allow(key)

    def reset(self) -> None:
        self._fallback.reset()
        try:
            for k in self.redis.scan_iter(f"{self.prefix}:*"):
                self.redis.delete(k)
        except Exception:  # noqa: BLE001
            pass


def _make_login_limiter():
    from app.core.config import get_settings

    s = get_settings()
    if s.task_backend == "rq":  # Redis is part of the deployment
        return RedisRateLimiter(s.redis_url, limit=10, window_seconds=300, prefix="modai:login")
    return RateLimiter(limit=10, window_seconds=300)


login_limiter = _make_login_limiter()
