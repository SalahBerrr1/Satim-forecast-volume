"""Authentication, role-based authorization, and strict CSV path confinement."""

from __future__ import annotations

import hmac
import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, Iterable, Optional

from fastapi import Depends, HTTPException, Request, Security
from fastapi.security import APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer

ROLE_LEVELS: Dict[str, int] = {
    "viewer": 1,
    "operator": 2,
    "admin": 3,
}

SAFE_VERSION_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

_bearer_scheme = HTTPBearer(auto_error=False)
_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


@dataclass(frozen=True)
class AuthenticatedPrincipal:
    """Verified identity extracted strictly from credentials, never from request body."""

    subject: str
    role: str


@dataclass(frozen=True)
class SecurityConfig:
    """Token registry loaded from environment variables; fails closed when unconfigured."""

    tokens: Dict[str, AuthenticatedPrincipal] = field(default_factory=dict)
    allowlisted_ingestion_dir: Optional[Path] = None

    @classmethod
    def from_env(cls, allowlisted_ingestion_dir: Optional[Path] = None) -> "SecurityConfig":
        token_map: Dict[str, AuthenticatedPrincipal] = {}

        # Optional JSON map: {"secret_token": {"role": "admin", "subject": "alice"}}
        raw_json = os.environ.get("MONITORING_API_TOKENS", "").strip()
        if raw_json:
            parsed = json.loads(raw_json)
            if not isinstance(parsed, dict):
                raise ValueError("MONITORING_API_TOKENS must be a JSON object.")
            for tok, meta in parsed.items():
                if not isinstance(tok, str) or not tok.strip() or not isinstance(meta, dict):
                    continue
                role = str(meta.get("role", "")).strip().lower()
                if role not in ROLE_LEVELS:
                    raise ValueError(f"Unsupported role '{role}' in MONITORING_API_TOKENS.")
                subj = str(meta.get("subject", f"svc_{role}")).strip() or f"svc_{role}"
                token_map[tok] = AuthenticatedPrincipal(subject=subj, role=role)

        # Convenience per-role environment variables
        for role, env_name in (
            ("viewer", "MONITORING_VIEWER_TOKEN"),
            ("operator", "MONITORING_OPERATOR_TOKEN"),
            ("admin", "MONITORING_ADMIN_TOKEN"),
        ):
            val = os.environ.get(env_name, "").strip()
            if val:
                token_map[val] = AuthenticatedPrincipal(subject=f"env_{role}", role=role)

        env_ingest = os.environ.get("MONITORING_INGESTION_DIR", "").strip()
        ingest_dir = Path(env_ingest).resolve() if env_ingest else allowlisted_ingestion_dir
        return cls(tokens=token_map, allowlisted_ingestion_dir=ingest_dir)

    def authenticate_token(self, presented: str) -> Optional[AuthenticatedPrincipal]:
        """Constant-time lookup without leaking tokens."""
        if not self.tokens or not presented:
            return None
        matched: Optional[AuthenticatedPrincipal] = None
        for secret, principal in self.tokens.items():
            if hmac.compare_digest(presented.encode("utf-8"), secret.encode("utf-8")):
                matched = principal
        return matched


def validate_safe_version_id(version_id: str) -> str:
    """Reject path traversal / unsafe characters in model version identifiers."""
    if not SAFE_VERSION_ID_RE.match(version_id) or ".." in version_id:
        raise HTTPException(
            status_code=400,
            detail="Invalid version_id format. Expected [A-Za-z0-9._-] without traversal.",
        )
    return version_id


def resolve_confined_csv_path(raw_path: str, allowlisted_dir: Path) -> Path:
    """Strictly confine CSV ingestion paths to `allowlisted_dir`, rejecting traversal & symlink escapes."""
    if not raw_path or "\x00" in raw_path:
        raise HTTPException(status_code=400, detail="Invalid empty or malformed csv_path.")

    root_resolved = allowlisted_dir.resolve()
    allowlisted_dir.mkdir(parents=True, exist_ok=True)
    root_resolved = allowlisted_dir.resolve()

    candidate_input = Path(raw_path)
    if ".." in candidate_input.parts:
        raise HTTPException(status_code=403, detail="Path traversal ('..') is forbidden.")

    if candidate_input.is_absolute():
        resolved_candidate = candidate_input.resolve(strict=False)
        if not resolved_candidate.is_relative_to(root_resolved):
            raise HTTPException(
                status_code=403,
                detail="Access denied: csv_path must reside inside the allowlisted ingestion directory.",
            )
        target = candidate_input
    else:
        target = root_resolved / candidate_input

    if target.suffix.lower() != ".csv":
        raise HTTPException(status_code=400, detail="Only .csv files are permitted for ingestion.")

    # Check every component along the relative path inside allowlisted_dir for symlink escapes
    try:
        rel_parts = target.resolve(strict=False).relative_to(root_resolved).parts
    except ValueError as exc:
        raise HTTPException(
            status_code=403,
            detail="Access denied: resolved path escapes the allowlisted ingestion directory.",
        ) from exc

    cur = root_resolved
    for part in rel_parts:
        cur = cur / part
        if cur.is_symlink():
            sym_target = cur.resolve(strict=False)
            if not sym_target.is_relative_to(root_resolved):
                raise HTTPException(
                    status_code=403,
                    detail="Access denied: symbolic link escapes allowlisted ingestion directory.",
                )

    resolved_final = target.resolve(strict=False)
    if not resolved_final.is_relative_to(root_resolved):
        raise HTTPException(
            status_code=403,
            detail="Access denied: path escapes allowlisted ingestion directory.",
        )
    if not resolved_final.exists() or not resolved_final.is_file():
        raise HTTPException(status_code=400, detail=f"CSV file not found in ingestion directory: {candidate_input.name}")

    return resolved_final


def require_role(min_role: str):
    """FastAPI dependency failing closed when auth is unconfigured, invalid (401), or unauthorized (403)."""
    if min_role not in ROLE_LEVELS:
        raise ValueError(f"Unknown required role: {min_role}")
    min_level = ROLE_LEVELS[min_role]

    def _dependency(
        request: Request,
        bearer: Optional[HTTPAuthorizationCredentials] = Security(_bearer_scheme),
        api_key: Optional[str] = Security(_api_key_header),
    ) -> AuthenticatedPrincipal:
        sec_cfg: Optional[SecurityConfig] = getattr(request.app.state, "monitoring_security", None)
        if sec_cfg is None or not sec_cfg.tokens:
            raise HTTPException(
                status_code=401,
                detail="Monitoring authentication is not configured (fail-closed).",
                headers={"WWW-Authenticate": "Bearer"},
            )

        presented = ""
        if bearer is not None and bearer.credentials:
            presented = bearer.credentials.strip()
        elif api_key:
            presented = api_key.strip()

        if not presented:
            raise HTTPException(
                status_code=401,
                detail="Missing monitoring authentication credentials.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        principal = sec_cfg.authenticate_token(presented)
        if principal is None:
            raise HTTPException(
                status_code=401,
                detail="Invalid monitoring authentication credentials.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if ROLE_LEVELS.get(principal.role, 0) < min_level:
            raise HTTPException(
                status_code=403,
                detail=f"Insufficient permissions: role '{principal.role}' cannot perform '{min_role}' operations.",
            )
        return principal

    return Depends(_dependency)
