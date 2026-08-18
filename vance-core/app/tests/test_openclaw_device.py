"""OpenClaw device identity + auth contract.

Verifies the Ed25519 identity, the EXACT v2 signed-payload format the
gateway reconstructs, hello operator-token extraction, the bootstrap
fallback file shape, and that NO secret ever appears in diagnostics.
"""

from __future__ import annotations

import base64
import hashlib
import json

import pytest

from app.services import openclaw_device as ocd


@pytest.fixture()
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(ocd, "_STORE", tmp_path / "dev.json")
    monkeypatch.setattr(ocd, "_cache", None)
    return tmp_path


def test_identity_is_stable_ed25519(store):
    did1 = ocd.device_id()
    pub1 = ocd.public_key_b64url()
    # second call → same persisted identity
    monkeypatch_cache_reset()
    assert ocd.device_id() == did1
    assert ocd.public_key_b64url() == pub1
    assert len(did1) == 64 and int(did1, 16) >= 0          # sha256 hex
    raw = base64.urlsafe_b64decode(pub1 + "=" * (-len(pub1) % 4))
    assert len(raw) == 32                                   # ed25519 raw pub
    assert hashlib.sha256(raw).hexdigest() == did1          # deviceId binding


def monkeypatch_cache_reset():
    ocd._cache = None


def test_sign_verifies_with_public_key(store):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import (
        Ed25519PublicKey,
    )
    payload = "v2|abc|cli|cli|operator|operator.write|123|tok|nonce"
    sig_b64 = ocd.sign(payload)
    raw_pub = base64.urlsafe_b64decode(
        ocd.public_key_b64url() + "=" * (-len(ocd.public_key_b64url()) % 4))
    sig = base64.urlsafe_b64decode(sig_b64 + "=" * (-len(sig_b64) % 4))
    Ed25519PublicKey.from_public_bytes(raw_pub).verify(
        sig, payload.encode("utf-8"))  # raises on mismatch


def test_v2_payload_exact_format(store):
    p = ocd.build_v2_payload(role="operator",
                             scopes=["operator.read", "operator.write"],
                             client_id="cli", client_mode="cli",
                             signed_at_ms=42, token="T", nonce="N")
    assert p == "v2|" + ocd.device_id() + "|cli|cli|operator|" \
        "operator.read,operator.write|42|T|N"
    # empty token → empty field (matches OpenClaw `token ?? ""`)
    p2 = ocd.build_v2_payload(role="node", scopes=[], client_id="cli",
                              client_mode="cli", signed_at_ms=1,
                              token=None, nonce="N")
    assert p2 == "v2|" + ocd.device_id() + "|cli|cli|node||1||N"


def test_device_block_shape(store):
    b = ocd.device_block(role="operator", scopes=ocd.OPERATOR_SCOPES,
                         client_id="cli", client_mode="cli", nonce="xyz",
                         token="tok")
    assert set(b) == {"id", "publicKey", "signature", "signedAt", "nonce"}
    assert b["nonce"] == "xyz"
    assert isinstance(b["signedAt"], int) and b["signedAt"] > 0
    assert b["id"] == ocd.device_id()


def test_extract_operator_token_variants():
    # primary entry is operator
    t, sc = ocd.extract_operator_token(
        {"auth": {"deviceToken": "OPTOK", "role": "operator",
                  "scopes": ["operator.write"]}})
    assert t == "OPTOK" and "operator.write" in sc
    # operator is in deviceTokens[] (primary is node)
    t, sc = ocd.extract_operator_token({"auth": {
        "deviceToken": "NODETOK", "role": "node", "scopes": [],
        "deviceTokens": [{"deviceToken": "OPTOK2", "role": "operator",
                          "scopes": ["operator.write"], "issuedAtMs": 1}]}})
    assert t == "OPTOK2"
    # no operator token present
    assert ocd.extract_operator_token({"auth": {"deviceToken": "x",
                                                "role": "node",
                                                "scopes": []}}) == (None, None)
    assert ocd.extract_operator_token({}) == (None, None)


def test_operator_token_persists(store):
    assert ocd.get_operator_token() == (None, None)
    ocd.set_operator_token("SECRET-TOK", ["operator.write", "operator.read"])
    tok, sc = ocd.get_operator_token()
    assert tok == "SECRET-TOK" and "operator.write" in sc
    ocd.clear_operator_token()
    assert ocd.get_operator_token() == (None, None)


def test_bootstrap_token_file_shape(tmp_path, monkeypatch, store):
    monkeypatch.setattr(ocd, "_openclaw_state_dir", lambda: tmp_path)
    tok = ocd.issue_bootstrap_token()
    data = json.loads((tmp_path / "devices" / "bootstrap.json").read_text())
    assert tok in data
    rec = data[tok]
    assert rec["token"] == tok
    assert rec["profile"]["roles"] == ["node", "operator"]
    assert "operator.write" in rec["profile"]["scopes"]
    assert rec["redeemedProfile"] == {"roles": [], "scopes": []}
    assert isinstance(rec["issuedAtMs"], int)


def test_status_redacts_all_secrets(store):
    ocd.set_operator_token("TOPSECRETTOKEN", ["operator.write", "operator.read"])
    s = ocd.status()
    blob = json.dumps(s)
    assert "TOPSECRETTOKEN" not in blob
    assert "PRIVATE KEY" not in blob and "privateKeyPem" not in blob
    assert s["identity_type"] == "ed25519_device"
    assert s["has_paired_operator_token"] is True
    assert s["has_operator_write"] is True
    assert "operator.write" in s["scopes_present"]
    assert len(s["device_id_prefix"]) == 12
