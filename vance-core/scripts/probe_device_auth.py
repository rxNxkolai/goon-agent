"""Diagnostic probe (NOT shipped): drive Vance's real device-auth client
against a manually-run gateway so we can read the gateway-side pairing
decision. Prints connect outcomes + hello.auth keys ONLY — never secrets.

Usage:
  set OPENCLAW_GATEWAY_TOKEN=<tok> ; set probe gateway on :18799
  python scripts/probe_device_auth.py
"""
from __future__ import annotations

import asyncio
import os
import tempfile

os.environ.setdefault("VANCE_DISABLE_OPENCLAW", "0")
os.environ["VANCE_DEVICE_STORE"] = os.path.join(
    tempfile.gettempdir(), f"probe-dev-{os.getpid()}.json")

from app.services import openclaw_device as dev  # noqa: E402
from app.services.openclaw_ws import OpenClawWsClient  # noqa: E402

PORT = int(os.environ.get("PROBE_PORT", "18799"))


def _summary(res: dict) -> dict:
    auth = (res or {}).get("auth") if isinstance(res, dict) else None
    out: dict = {"has_auth": isinstance(auth, dict)}
    if isinstance(auth, dict):
        out["auth_keys"] = sorted(auth.keys())
        out["primary_role"] = auth.get("role")
        out["primary_scopes"] = auth.get("scopes")
        dts = auth.get("deviceTokens")
        if isinstance(dts, list):
            out["deviceTokens_roles"] = [d.get("role") for d in dts
                                         if isinstance(d, dict)]
            out["deviceTokens_scopes"] = [d.get("scopes") for d in dts
                                          if isinstance(d, dict)]
    return out


async def main() -> None:
    only = os.environ.get("PROBE_STRATS", "silent_pair,bootstrap").split(",")
    for strat in [s for s in only if s]:
        c = OpenClawWsClient()
        c._ws_url = lambda: f"ws://127.0.0.1:{PORT}/"  # type: ignore
        print(f"\n=== strategy: {strat} ===", flush=True)
        try:
            nonce = await c._open_socket()
            print(f"challenge nonce ok len={len(nonce)}", flush=True)
            if strat == "silent_pair":
                shared = c._shared_token()
                params = c._connect_params(
                    role="operator", scopes=list(dev.OPERATOR_SCOPES),
                    auth={"token": shared}, signed_token=shared, nonce=nonce)
            else:
                bt = dev.issue_bootstrap_token()
                params = c._connect_params(
                    role="node", scopes=[], auth={"bootstrapToken": bt},
                    signed_token=bt, nonce=nonce)
            print("client.id/mode =",
                  params["client"]["id"], params["client"]["mode"], flush=True)
            ok, res = await c._send_connect_params(params)
            print(f"connect ok={ok}", flush=True)
            if ok:
                print("hello.auth summary:", _summary(res), flush=True)
                t, sc = dev.extract_operator_token(res)
                print(f"extracted operator token? {bool(t)} scopes={sc}",
                      flush=True)
            else:
                print("connect error:", {k: res.get(k) for k in
                                          ("code", "message")}, flush=True)
        except Exception as exc:  # noqa: BLE001
            print(f"{strat} EXC: {type(exc).__name__}: {exc}", flush=True)
        finally:
            await c._teardown_socket()


if __name__ == "__main__":
    asyncio.run(main())
