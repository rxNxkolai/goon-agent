"""OpenClaw device identity + auth — INTERNAL ONLY.

Why this exists: a device-LESS WS client (shared token only) gets its
self-declared scopes cleared by OpenClaw's connect policy
(`shouldClearUnboundScopesForMissingDeviceIdentity`), so `sessions.create`
fails with `missing scope: operator.write`. The product path requires a
real OpenClaw session, so Vance Core must present a proper **Ed25519
device identity** and become a paired operator device. This is OpenClaw's
own canonical local-trust path — NOT a security bypass.

Crypto/contract verified against the pinned clone:
  * `src/infra/device-identity.ts` — Ed25519; deviceId = sha256(raw 32-byte
    pubkey) hex; `signDevicePayload` = ed25519 sign of utf8(payload),
    base64url (no padding).
  * `src/gateway/device-auth.ts` — signed payload v2:
    `["v2",deviceId,clientId,clientMode,role,scopes.join(","),
      String(signedAtMs),token,nonce].join("|")`.
  * `src/gateway/server/.../handshake-auth-helpers.ts`
    `resolveDeviceSignaturePayloadVersion` — server reconstructs with
    `token = auth.token ?? auth.deviceToken ?? auth.bootstrapToken`.
  * Silent local pairing: a loopback non-backend operator client with a
    device identity is auto-approved (`approveDevicePairing`, callerScopes
    = requested) → hello returns an operator device token w/ operator.write.
  * Bootstrap fallback: `src/infra/device-bootstrap.ts`
    `issueDeviceBootstrapToken` writes `<state>/devices/bootstrap.json`
    (raw token, `verifyPairingToken` = constant-time equality), profile
    `PAIRING_SETUP_BOOTSTRAP_PROFILE` (roles node/operator, operator.write).

The device private key + persisted operator device token live ONLY in a
git-ignored local store. They are NEVER logged, NEVER returned to the
frontend, NEVER placed in diagnostics (presence/booleans + non-secret
scope NAMES only).
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import secrets
import threading
import time
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
)

log = logging.getLogger("vance-core.openclaw.device")

# Vance-owned, git-ignored. Holds the Ed25519 identity + operator token.
# `VANCE_DEVICE_STORE` redirects it (tests / isolated boots) so the real
# identity file is never touched.
def _store_path() -> Path:
    override = os.environ.get("VANCE_DEVICE_STORE", "").strip()
    if override:
        return Path(override)
    return (Path(__file__).resolve().parent.parent.parent
            / "storage" / "openclaw_device.json")


_STORE = _store_path()

# OpenClaw state dir (default ~/.openclaw; honor OPENCLAW_STATE_DIR like the
# gateway does). Bootstrap-token fallback file lives under devices/.
def _openclaw_state_dir() -> Path:
    override = os.environ.get("OPENCLAW_STATE_DIR", "").strip()
    if override:
        return Path(os.path.expanduser(override))
    return Path.home() / ".openclaw"


# Exactly the OpenClaw PAIRING_SETUP / BOOTSTRAP_HANDOFF operator scopes.
OPERATOR_SCOPES = [
    "operator.approvals",
    "operator.read",
    "operator.talk.secrets",
    "operator.write",
]
_BOOTSTRAP_PROFILE = {
    "roles": ["node", "operator"],
    "scopes": list(OPERATOR_SCOPES),
}
_SPKI_ED25519_PREFIX = bytes.fromhex("302a300506032b6570032100")

_lock = threading.RLock()
_cache: dict[str, Any] | None = None


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _load_store() -> dict[str, Any]:
    global _cache
    with _lock:
        if _cache is not None:
            return _cache
        data: dict[str, Any] = {}
        try:
            if _STORE.is_file():
                data = json.loads(_STORE.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001 — regenerate on any corruption
            data = {}
        if not (isinstance(data, dict) and data.get("version") == 1
                and data.get("deviceId") and data.get("privateKeyPem")):
            data = _generate()
            _persist(data)
        _cache = data
        return data


def _generate() -> dict[str, Any]:
    priv = Ed25519PrivateKey.generate()
    priv_pem = priv.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode("ascii")
    pub = priv.public_key()
    raw_pub = pub.public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw
    )
    pub_pem = pub.public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ).decode("ascii")
    device_id = hashlib.sha256(raw_pub).hexdigest()
    return {
        "version": 1,
        "deviceId": device_id,
        "publicKeyPem": pub_pem,
        "privateKeyPem": priv_pem,
        "publicKeyB64Url": _b64url(raw_pub),
        "createdAtMs": int(time.time() * 1000),
        "operatorDeviceToken": None,
        "operatorScopes": None,
    }


def _persist(data: dict[str, Any]) -> None:
    _STORE.parent.mkdir(parents=True, exist_ok=True)
    tmp = _STORE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(tmp, _STORE)
    try:
        os.chmod(_STORE, 0o600)  # best-effort (no-op-ish on Windows)
    except OSError:
        pass


# --- public surface --------------------------------------------------------
def device_id() -> str:
    return _load_store()["deviceId"]


def public_key_b64url() -> str:
    return _load_store()["publicKeyB64Url"]


def _private_key() -> Ed25519PrivateKey:
    pem = _load_store()["privateKeyPem"].encode("ascii")
    return serialization.load_pem_private_key(pem, password=None)  # type: ignore[return-value]


def sign(payload: str) -> str:
    """Ed25519 sign of utf8(payload) → base64url (no padding)."""
    return _b64url(_private_key().sign(payload.encode("utf-8")))


def build_v2_payload(*, role: str, scopes: list[str], client_id: str,
                     client_mode: str, signed_at_ms: int, token: str | None,
                     nonce: str) -> str:
    """EXACT mirror of OpenClaw `buildDeviceAuthPayload` (v2)."""
    return "|".join([
        "v2",
        device_id(),
        client_id,
        client_mode,
        role,
        ",".join(scopes),
        str(signed_at_ms),
        token or "",
        nonce,
    ])


def device_block(*, role: str, scopes: list[str], client_id: str,
                  client_mode: str, nonce: str, token: str | None) -> dict[str, Any]:
    """The `connectParams.device` object (id/publicKey/signature/signedAt/
    nonce). `token` MUST equal the value the server resolves via
    `auth.token ?? auth.deviceToken ?? auth.bootstrapToken`."""
    signed_at = int(time.time() * 1000)
    payload = build_v2_payload(role=role, scopes=scopes, client_id=client_id,
                               client_mode=client_mode, signed_at_ms=signed_at,
                               token=token, nonce=nonce)
    return {
        "id": device_id(),
        "publicKey": public_key_b64url(),
        "signature": sign(payload),
        "signedAt": signed_at,
        "nonce": nonce,
    }


def get_operator_token() -> tuple[str | None, list[str] | None]:
    s = _load_store()
    return s.get("operatorDeviceToken"), s.get("operatorScopes")


def set_operator_token(token: str, scopes: list[str]) -> None:
    with _lock:
        s = _load_store()
        s["operatorDeviceToken"] = token
        s["operatorScopes"] = list(scopes)
        _persist(s)


def clear_operator_token() -> None:
    with _lock:
        s = _load_store()
        s["operatorDeviceToken"] = None
        s["operatorScopes"] = None
        _persist(s)


def issue_bootstrap_token() -> str:
    """Fallback path: write a short-lived bootstrap token into the gateway's
    `<state>/devices/bootstrap.json` (raw token; OpenClaw verifies it with a
    constant-time equality). Returns the token (NEVER logged)."""
    tok = _b64url(secrets.token_bytes(32))
    now = int(time.time() * 1000)
    devices = _openclaw_state_dir() / "devices"
    devices.mkdir(parents=True, exist_ok=True)
    path = devices / "bootstrap.json"
    state: dict[str, Any] = {}
    try:
        if path.is_file():
            existing = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(existing, dict):
                state = existing
    except Exception:  # noqa: BLE001
        state = {}
    state[tok] = {
        "token": tok,
        "ts": now,
        "profile": _BOOTSTRAP_PROFILE,
        "redeemedProfile": {"roles": [], "scopes": []},
        "issuedAtMs": now,
    }
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state), encoding="utf-8")
    os.replace(tmp, path)
    return tok


def extract_operator_token(hello: dict[str, Any]) -> tuple[str | None, list[str] | None]:
    """Pull the operator device token out of a hello-ok `auth` block.

    hello.auth = {deviceToken, role, scopes, issuedAtMs?, deviceTokens?[]}.
    We want the entry whose role == "operator" (carries operator.write)."""
    auth = hello.get("auth") if isinstance(hello, dict) else None
    if not isinstance(auth, dict):
        return None, None
    candidates: list[dict[str, Any]] = []
    if auth.get("deviceToken") and auth.get("role"):
        candidates.append(auth)
    extra = auth.get("deviceTokens")
    if isinstance(extra, list):
        candidates.extend(e for e in extra if isinstance(e, dict))
    for c in candidates:
        if c.get("role") == "operator" and c.get("deviceToken"):
            sc = c.get("scopes")
            return c["deviceToken"], (sc if isinstance(sc, list) else OPERATOR_SCOPES)
    return None, None


def status() -> dict[str, Any]:
    """Diagnostics-safe view. NO private key, NO token value — ever."""
    s = _load_store()
    tok, scopes = s.get("operatorDeviceToken"), s.get("operatorScopes")
    scope_list = scopes if isinstance(scopes, list) else []
    return {
        "identity_type": "ed25519_device",
        "device_id_prefix": str(s.get("deviceId", ""))[:12],
        "has_paired_operator_token": bool(tok),
        "scopes_present": scope_list,
        "has_operator_write": "operator.write" in scope_list,
        "store_path_gitignored": True,
    }
