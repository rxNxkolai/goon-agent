"""OpenClaw WS client — not-connected safety + real handshake roundtrip.

The handshake test stands up a minimal in-process gateway stub that
speaks the verified protocol (emit `connect.challenge`, expect a
`connect` req, reply `hello-ok`) to prove the client's frame shapes are
correct without a real OpenClaw build.
"""

from __future__ import annotations

import asyncio
import json

import pytest
import websockets

from app.services.openclaw_ws import OpenClawWsClient


@pytest.mark.asyncio
async def test_request_when_not_connected_is_safe():
    c = OpenClawWsClient()
    res = await c.request("health", {})
    assert res["ok"] is False
    assert res["error"]["code"] == "not_connected"
    assert c.status()["state"] == "not_started"


@pytest.mark.asyncio
async def test_disabled_start_noop(monkeypatch):
    monkeypatch.setenv("VANCE_DISABLE_OPENCLAW", "1")
    c = OpenClawWsClient()
    await c.start()
    assert c.status()["connected"] is False
    assert "disabled" in c.status()["detail"]


@pytest.mark.asyncio
async def test_handshake_roundtrip(monkeypatch, tmp_path):
    """Bootstrap-first device-auth: connect #1 (node + bootstrap token) →
    hello carries an operator device token → persisted → connect #2
    (operator + device token) → LIVE. cli/cli + Ed25519 device block."""
    monkeypatch.setenv("VANCE_DISABLE_OPENCLAW", "0")
    from app.services import openclaw_device as dev
    # Isolate the device store so this test deterministically starts with
    # NO persisted operator token → exercises the bootstrap-first path.
    monkeypatch.setattr(dev, "_STORE", tmp_path / "dev.json")
    monkeypatch.setattr(dev, "_cache", None)
    monkeypatch.setattr(dev, "issue_bootstrap_token", lambda: "bt-stub")
    connects: list[dict] = []

    async def gateway_stub(ws):
        await ws.send(json.dumps({"type": "event", "event": "connect.challenge",
                                  "payload": {"nonce": "n-123", "ts": 1}}))
        raw = await ws.recv()
        msg = json.loads(raw)
        connects.append(msg["params"])
        # Always return an operator device token in hello (simulates a
        # working bootstrap-handoff AND a device-token reconnect).
        await ws.send(json.dumps({
            "type": "res", "id": msg["id"], "ok": True,
            "payload": {"type": "hello-ok", "protocol": 3,
                        "server": {"version": "test-1", "connId": "c1"},
                        "features": {"methods": ["health"], "events": []},
                        "snapshot": {},
                        "auth": {"deviceToken": "OPTOK", "role": "operator",
                                 "scopes": ["operator.read", "operator.write"],
                                 "issuedAtMs": 1},
                        "policy": {"maxPayload": 1, "maxBufferedBytes": 1,
                                   "tickIntervalMs": 1000}},
        }))
        try:
            while True:
                r = json.loads(await ws.recv())
                await ws.send(json.dumps({"type": "res", "id": r["id"],
                                          "ok": True, "payload": {"ok": True}}))
        except Exception:  # noqa: BLE001 — connection closed
            pass

    async with websockets.serve(gateway_stub, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]
        c = OpenClawWsClient()
        monkeypatch.setattr(c, "_ws_url", lambda: f"ws://127.0.0.1:{port}/")
        await c.start()
        # Keepalive loop never completes on its own; await the live signal.
        assert await c.wait_live(5.0) is True
        assert c.status()["state"] == "live", c.status()
        assert c.status()["protocol"] == 3
        assert c.status()["has_operator_write"] is True
        health = await c.health()
        assert health["ok"] is True
        await c.stop()

    # connect #1 = bootstrap (node + bootstrapToken); a later connect uses
    # the issued operator device token. All cli/cli + Ed25519 device block.
    first = connects[0]
    assert first["minProtocol"] == 3 and first["maxProtocol"] == 3
    assert first["client"]["id"] == "cli" and first["client"]["mode"] == "cli"
    assert first["role"] == "node"
    assert first["auth"].get("bootstrapToken") == "bt-stub"
    db = first["device"]
    assert set(db) == {"id", "publicKey", "signature", "signedAt", "nonce"}
    assert db["nonce"] == "n-123" and len(db["id"]) == 64
    assert any(c2.get("role") == "operator"
               and c2.get("auth", {}).get("deviceToken") == "OPTOK"
               for c2 in connects)


@pytest.mark.asyncio
async def test_keepalive_retries_past_old_cap_until_live(monkeypatch):
    """Cold start can exceed the old fixed 3-attempt window; the keepalive must
    keep retrying until live (this is the no-manual-reconnect fix)."""
    from app.services import openclaw_ws as wsmod
    monkeypatch.setenv("VANCE_DISABLE_OPENCLAW", "0")
    monkeypatch.setattr(wsmod, "_CONNECT_RETRY_BACKOFF_S", 0.01)
    monkeypatch.setattr(wsmod, "_MAX_BACKOFF", 0.01)
    monkeypatch.setattr(wsmod, "_LIVE_RECHECK_S", 0.01)

    c = wsmod.OpenClawWsClient()
    calls = {"n": 0}

    async def fake_connect_once():
        calls["n"] += 1
        if calls["n"] >= 5:  # succeed only on the 5th try — past the old cap of 3
            c._state = "live"
            c._reader = asyncio.create_task(asyncio.sleep(3600))
        else:
            c._state = "degraded"

    async def _noop():
        pass

    monkeypatch.setattr(c, "_connect_once", fake_connect_once)
    monkeypatch.setattr(c, "_teardown_socket", _noop)

    await c.start()
    assert await c.wait_live(5.0) is True
    assert calls["n"] >= 5, f"only {calls['n']} attempts — old cap not exceeded"
    assert c.status()["keepalive"] is True
    await c.stop()


@pytest.mark.asyncio
async def test_keepalive_rearms_after_live_drop(monkeypatch):
    """A live socket that drops must be re-armed automatically (reconnects++)."""
    from app.services import openclaw_ws as wsmod
    monkeypatch.setenv("VANCE_DISABLE_OPENCLAW", "0")
    monkeypatch.setattr(wsmod, "_CONNECT_RETRY_BACKOFF_S", 0.01)
    monkeypatch.setattr(wsmod, "_LIVE_RECHECK_S", 0.01)

    c = wsmod.OpenClawWsClient()

    async def fake_connect_once():
        c._state = "live"
        c._reader = asyncio.create_task(asyncio.sleep(3600))

    async def _noop():
        pass

    monkeypatch.setattr(c, "_connect_once", fake_connect_once)
    monkeypatch.setattr(c, "_teardown_socket", _noop)

    await c.start()
    assert await c.wait_live(5.0) is True
    assert c.status()["reconnects"] == 0

    # Simulate a silent socket drop.
    c._reader.cancel()
    for _ in range(300):
        await asyncio.sleep(0.01)
        if c.status()["reconnects"] >= 1:
            break
    assert c.status()["reconnects"] >= 1, "keepalive did not re-arm after drop"
    await c.stop()
