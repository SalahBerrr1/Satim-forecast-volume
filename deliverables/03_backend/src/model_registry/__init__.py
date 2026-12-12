"""Lightweight persistent model registry with BEGIN IMMEDIATE locking, checksums, recovery & rollback."""

from .registry import (
    ensure_champion_seeded,
    get_active_champion_pointer,
    get_champion,
    get_model_version,
    list_model_versions,
    load_bundle_compat,
    promote_to_champion,
    reconcile_registry_and_pointer,
    register_model_version,
    rollback_to_version,
    sha256_file,
    update_model_status,
    verify_and_load_registered_bundle,
    verify_artifact_checksum,
)

__all__ = [
    "ensure_champion_seeded",
    "get_active_champion_pointer",
    "get_champion",
    "get_model_version",
    "list_model_versions",
    "load_bundle_compat",
    "promote_to_champion",
    "reconcile_registry_and_pointer",
    "register_model_version",
    "rollback_to_version",
    "sha256_file",
    "update_model_status",
    "verify_and_load_registered_bundle",
    "verify_artifact_checksum",
]
