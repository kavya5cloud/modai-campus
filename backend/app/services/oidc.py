"""Campus single sign-on with OpenID Connect (authorization code flow with PKCE).

Works with any standards-compliant identity provider: Keycloak (which can federate Active Directory,
LDAP and SAML/Shibboleth), AD FS, Entra ID, Google Workspace and others.

The login state (state, nonce, PKCE verifier, where to go next) travels in a short-lived, signed,
httpOnly cookie, so any API process can finish a login that another one started.
"""

import base64
import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass
from functools import lru_cache
from urllib.parse import urlencode

import httpx
import jwt

from app.core.config import get_settings

STATE_COOKIE = "modai_sso"
STATE_TTL = 600
ROLE_PRIORITY = ("faculty", "researcher", "staff", "student")

_process_secret = secrets.token_bytes(32)


class SSOError(Exception):
    pass


def enabled() -> bool:
    s = get_settings()
    return bool(s.oidc_issuer and s.oidc_client_id)


def _secret() -> bytes:
    key = get_settings().secret_key
    return key.encode() if key else _process_secret


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign(payload: dict) -> str:
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    mac = _b64(hmac.new(_secret(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{mac}"


def unsign(token: str, max_age: int = STATE_TTL) -> dict:
    try:
        body, mac = token.split(".", 1)
    except ValueError as exc:
        raise SSOError("Malformed login state.") from exc
    expected = _b64(hmac.new(_secret(), body.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(mac, expected):
        raise SSOError("Login state was tampered with.")
    payload = json.loads(_unb64(body))
    if time.time() - payload.get("t", 0) > max_age:
        raise SSOError("The sign-in took too long. Try again.")
    return payload


@lru_cache
def discovery() -> dict:
    s = get_settings()
    url = s.oidc_discovery_url or s.oidc_issuer.rstrip("/") + "/.well-known/openid-configuration"
    r = httpx.get(url, timeout=10)
    r.raise_for_status()
    return r.json()


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(discovery()["jwks_uri"], cache_keys=True, lifespan=3600)


def redirect_uri() -> str:
    s = get_settings()
    return s.public_url.rstrip("/") + "/api/auth/oidc/callback"


def start(next_path: str) -> tuple[str, str]:
    """Return (authorization URL, signed state cookie value)."""
    s = get_settings()
    state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    challenge = _b64(hashlib.sha256(verifier.encode()).digest())
    params = {
        "response_type": "code",
        "client_id": s.oidc_client_id,
        "redirect_uri": redirect_uri(),
        "scope": s.oidc_scopes,
        "state": state,
        "nonce": nonce,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    url = discovery()["authorization_endpoint"] + "?" + urlencode(params)
    cookie = sign({"s": state, "n": nonce, "v": verifier, "next": next_path, "t": int(time.time())})
    return url, cookie


@dataclass
class Identity:
    subject: str          # issuer|sub, stable across email changes
    email: str
    name: str
    groups: list[str]
    org_unit_code: str | None


def finish(code: str, state: str, cookie: str | None) -> tuple[Identity, str]:
    """Exchange the code, verify the ID token, and return the identity and the page to open next."""
    if not cookie:
        raise SSOError("The sign-in session was lost (cookies blocked?). Try again.")
    saved = unsign(cookie)
    if not hmac.compare_digest(saved["s"], state):
        raise SSOError("Sign-in state mismatch. Try again.")
    s = get_settings()
    meta = discovery()
    r = httpx.post(
        meta["token_endpoint"],
        data={"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri(), "code_verifier": saved["v"]},
        auth=(s.oidc_client_id, s.oidc_client_secret) if s.oidc_client_secret else None,
        timeout=15,
    )
    if r.status_code >= 400:
        raise SSOError(f"The identity provider refused the sign-in ({r.status_code}).")
    tokens = r.json()
    id_token = tokens.get("id_token")
    if not id_token:
        raise SSOError("The identity provider returned no ID token.")
    key = _jwks_client().get_signing_key_from_jwt(id_token).key
    claims = jwt.decode(
        id_token, key, algorithms=["RS256", "RS384", "RS512", "ES256", "ES384", "PS256"],
        audience=s.oidc_client_id, issuer=s.oidc_issuer, options={"require": ["exp", "iat", "sub"]}, leeway=60,
    )
    if claims.get("nonce") != saved["n"]:
        raise SSOError("Sign-in nonce mismatch. Try again.")
    if (not claims.get("email") or s.oidc_groups_claim not in claims) and meta.get("userinfo_endpoint") and tokens.get("access_token"):
        info = httpx.get(meta["userinfo_endpoint"], headers={"Authorization": f"Bearer {tokens['access_token']}"}, timeout=10)
        if info.status_code == 200:
            claims = {**info.json(), **claims}
    email = (claims.get("email") or "").strip().lower()
    if not email:
        raise SSOError("Your campus account has no email address, which modAI needs.")
    if claims.get("email_verified") is False:
        raise SSOError("Your campus email address is not verified.")
    groups = claims.get(s.oidc_groups_claim) or []
    if isinstance(groups, str):
        groups = [groups]
    groups = [str(g).rsplit("/", 1)[-1] for g in groups]  # Keycloak sends "/parent/group" paths
    name = claims.get("name") or " ".join(x for x in (claims.get("given_name"), claims.get("family_name")) if x) or claims.get("preferred_username") or email.split("@")[0]
    unit = claims.get(s.oidc_org_unit_claim) if s.oidc_org_unit_claim else None
    identity = Identity(
        subject=f"{s.oidc_issuer}|{claims['sub']}", email=email, name=str(name)[:200], groups=groups,
        org_unit_code=str(unit[0] if isinstance(unit, list) and unit else unit) if unit else None,
    )
    return identity, saved.get("next") or "/"


def campus_role_for(groups: list[str]) -> str | None:
    mapped = {get_settings().oidc_role_map.get(g) for g in groups} - {None}
    for role in ROLE_PRIORITY:
        if role in mapped:
            return role
    return None


def admin_role_for(groups: list[str]) -> str | None:
    s = get_settings()
    if set(groups) & set(s.oidc_admin_groups):
        return "it_admin"
    if set(groups) & set(s.oidc_auditor_groups):
        return "auditor"
    return None
