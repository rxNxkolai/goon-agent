"""OpenClaw WebSocket control-plane client — INTERNAL ONLY.

Implements the gateway wire protocol (OPENCLAW_CAPABILITY_MAP §2,
PROTOCOL_VERSION 3) verified against the pinned clone source
(`src/gateway/client.ts`, `protocol/schema/frames.ts`):

  1. open WS to the supervisor-owned loopback gateway
  2. server emits  event `connect.challenge {nonce,ts}`
  3. client sends  req  `connect` with ConnectParams (token auth, role
     operator, protocol pinned to 3)
  4. server replies res `hello-ok {protocol,server,features,snapshot,...}`
  5. afterwards: `req`/`res` for methods, `event` frames for streaming

The operator token is INTERNAL (full owner power) — never logged, never
sent to the frontend. The client degrades cleanly (never blocks app
startup) and surfaces its state to diagnostics.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import platform
import uuid
from collections.abc import Callable
from typing import Any

import websockets

from app import __version__
from app.services.openclaw_supervisor import SUPERVISOR

log = logging.getLogger("vance-core.openclaw.ws")

PROTOCOL_VERSION = 3
_CONNECT_TIMEOUT = 45.0  # bumped from 10s — Windows device-pair handshake exceeds 10s on first connect after gateway boot, producing TimeoutError during opening handshake + code=1006 close. 45s aligns with supervisor's Windows-bootstrap handoff.
_WS_PING_TIMEOUT = 30.0
_WS_CLOSE_TIMEOUT = 10.0
# The first device-bootstrap pairing handshake can take tens of seconds
# (cold file I/O + verify + pair + snapshot). Wait longer than the gateway's
# (extended) preauth handshake timeout so we don't give up before it pairs.
_CONNECT_RES_TIMEOUT = 60.0
_HANDSHAKE_BUDGET = 150.0  # bootstrap (≤60s) → device-token reconnect, +margin
_REQUEST_TIMEOUT = 30.0
# First-connect device-auth bootstrap can fail transiently after a fresh
# gateway spawn ("bootstrap: hello carried no operator token"): the gateway
# isn't ready to mint the operator token yet. Auto-retry the whole connect a
# few times with backoff before giving up (mirrors the manual
# /api/v3/openclaw/reconnect, but unattended).
_MAX_CONNECT_ATTEMPTS = 3
_CONNECT_RETRY_BACKOFF_S = 3.0
_MAX_BACKOFF = 30.0
# How often the keepalive loop re-checks a live socket for a silent drop.
_LIVE_RECHECK_S = 5.0


class OpenClawWsClient:
    def __init__(self) -> None:
        self._ws: Any = None
        self._reader: asyncio.Task | None = None
        self._pending: dict[str, asyncio.Future] = {}
        self._event_handlers: list[Callable[[str, dict], None]] = []
        self._connected = asyncio.Event()
        self._hello: dict[str, Any] | None = None
        self._connect_attempts = 0  # cumulative connect attempts since start()
        self._reconnects = 0  # times the keepalive re-armed after a live drop
        self._keepalive = True  # self-heal: keep the WS live until stop()
        self._live_event = asyncio.Event()  # set while the WS is live
        self._state = "not_started"  # not_started|connecting|live|degraded|down
        self._detail = "ws client idle"
        self._stop = False
        self._supervisor = None
        self._device_auth: dict[str, Any] = {"ok": False, "reason": "not attempted"}
        self._connect_bg: asyncio.Task | None = None

    # --- introspection -----------------------------------------------------
    @property
    def state(self) -> str:
        return self._state

    def status(self) -> dict[str, Any]:
        srv = (self._hello or {}).get("server", {}) if self._hello else {}
        from app.services import openclaw_device as dev

        dstat = dev.status()
        return {
            "state": self._state,
            "detail": self._detail,
            "connected": self._connected.is_set(),
            "connect_attempts": self._connect_attempts,
            "max_connect_attempts": _MAX_CONNECT_ATTEMPTS,
            "keepalive": self._keepalive,
            "reconnects": self._reconnects,
            "protocol": (self._hello or {}).get("protocol"),
            "server_version": srv.get("version"),
            "device_auth": {
                "ok": bool(self._device_auth.get("ok")),
                "mode": self._device_auth.get("mode"),
                "reason": self._device_auth.get("reason"),
                "trace": self._device_auth.get("trace"),
                "identity_type": dstat["identity_type"],
                "device_id_prefix": dstat["device_id_prefix"],
                "has_paired_operator_token": dstat["has_paired_operator_token"],
                "scopes_present": dstat["scopes_present"],
                "has_operator_write": dstat["has_operator_write"],
            },
            "has_operator_write": dstat["has_operator_write"]
            and self._connected.is_set(),
        }

    def on_event(self, handler: Callable[[str, dict], None]) -> None:
        self._event_handlers.append(handler)

    def _ws_url(self) -> str:
        base = SUPERVISOR.base_url.replace("http://", "ws://").replace("https://", "wss://")
        return base.rstrip("/") + "/"

    # --- lifecycle ---------------------------------------------------------
    async def start(self) -> None:
        """Best-effort connect; never raises, never blocks app startup."""
        from app.config import openclaw_disabled

        if openclaw_disabled():
            self._state = "not_started"
            self._detail = "openclaw disabled (VANCE_DISABLE_OPENCLAW)"
            return
        self._stop = False
        self._state = "connecting"
        self._detail = "device-auth handshake in progress"

        async def _bg() -> None:
            # Self-healing keepalive. The gateway cold start can take 60-130s —
            # far longer than a fixed 3-attempt window — and a live socket can
            # later drop. This loop connects (retrying through the cold start
            # with capped backoff) until live, then watches the live socket and
            # RE-ARMS on a drop, so a stable operator-write WS is reached and
            # held unattended with no manual /reconnect. It exits only on stop().
            backoff = _CONNECT_RETRY_BACKOFF_S
            while not self._stop and self._keepalive:
                if self._state != "live":
                    self._connect_attempts += 1
                    try:
                        await asyncio.wait_for(self._connect_once(),
                                               timeout=_HANDSHAKE_BUDGET)
                    except Exception as exc:  # noqa: BLE001 — degrade, never crash
                        self._state = "degraded"
                        self._detail = (f"connect attempt {self._connect_attempts} "
                                        f"failed: {type(exc).__name__}")
                        self._device_auth = {"ok": False,
                                             "reason": f"{type(exc).__name__}"}
                        log.warning("OpenClaw WS %s", self._detail)
                    if self._state == "live":
                        log.info("OpenClaw WS live after %d attempt(s)",
                                 self._connect_attempts)
                        self._live_event.set()
                        backoff = _CONNECT_RETRY_BACKOFF_S  # reset for next drop
                    else:
                        # Bootstrap token not yet mintable / gateway still warming
                        # — tear down the half-open socket and retry after backoff.
                        with contextlib.suppress(Exception):
                            await self._teardown_socket()
                        if self._stop:
                            break
                        log.info("OpenClaw WS not live (%s); retrying in %.0fs",
                                 self._detail, backoff)
                        await asyncio.sleep(backoff)
                        backoff = min(backoff * 2, _MAX_BACKOFF)
                        continue
                # Live: poll calmly for a silently-dropped socket and re-arm.
                await asyncio.sleep(_LIVE_RECHECK_S)
                if not self._stop and (self._state == "down"
                                       or self._reader is None
                                       or self._reader.done()):
                    self._reconnects += 1
                    self._state = "down"
                    self._detail = "ws dropped — re-arming"
                    self._live_event.clear()
                    log.info("OpenClaw WS dropped; reconnecting (#%d)",
                             self._reconnects)
                    with contextlib.suppress(Exception):
                        await self._teardown_socket()

        # Device-auth/pairing can hold the connect open; run it off the
        # startup path so boot + /health stay responsive.
        self._connect_bg = asyncio.create_task(_bg())

    async def wait_live(self, timeout: float = _HANDSHAKE_BUDGET) -> bool:
        """Await until the WS reaches a live state (keepalive may still re-arm
        later). Returns True if live within `timeout`, else False. Lets callers
        await readiness without awaiting the never-completing keepalive task."""
        try:
            await asyncio.wait_for(self._live_event.wait(), timeout)
            return True
        except (asyncio.TimeoutError, Exception):  # noqa: BLE001
            return self._state == "live"

    async def stop(self) -> None:
        self._stop = True
        self._live_event.clear()
        if self._connect_bg:
            self._connect_bg.cancel()
            # CancelledError is BaseException, not Exception — suppress it too,
            # else cancelling the (now perpetual) keepalive task escapes stop().
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._connect_bg
            self._connect_bg = None
        if self._reader:
            self._reader.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._reader
        if self._ws is not None:
            with contextlib.suppress(Exception):
                await self._ws.close()
        self._ws = None
        self._connected.clear()
        self._state = "not_started"
        self._detail = "ws client stopped"

    async def _connect_once(self) -> None:
        """Establish a LIVE operator connection using a paired Ed25519
        device identity (so OpenClaw grants operator.write). Order:
          1. persisted operator device token → device-token connect
          2. else silent local pairing       → operator connect; the
             loopback gateway auto-approves a device-identity client and
             hello returns the operator device token (persisted)
          3. else bootstrap-token fallback   → node connect that yields an
             operator device token, then a device-token connect

        A device-LESS client gets its scopes cleared by OpenClaw's connect
        policy — that was the `missing scope: operator.write` blocker.
        """
        self._state = "connecting"
        from app.services import openclaw_device as dev

        tok, _scopes = dev.get_operator_token()
        # Evidence (gateway build 2026.4.11-beta.1): a `silent_pair` connect
        # is NOT silently auto-approved — the gateway holds it open until
        # the handshake-timeout fires AND it registers a pending *operator*
        # pairing for our deviceId, which then poisons a subsequent
        # `bootstrap` connect into a `role-upgrade` (skips the silent
        # bootstrap-handoff). So silent_pair is removed from the auto chain;
        # bootstrap-first keeps the device `not-paired` for the handoff.
        attempts = (["device_token", "bootstrap"]
                    if tok else ["bootstrap"])
        last_err = "no attempt"
        trace: list[str] = []
        for strat in attempts:
            try:
                ok, detail = await self._handshake(strat)
            except Exception as exc:  # noqa: BLE001 — try next strategy
                ok, detail = False, f"{strat}: {type(exc).__name__}: {exc}"
            trace.append(detail)
            if ok:
                return
            last_err = detail
            await self._teardown_socket()
        self._state = "degraded"
        self._device_auth = {"ok": False, "reason": last_err, "trace": trace}
        self._detail = f"device-auth failed: {last_err}"
        log.warning("OpenClaw WS %s", self._detail)

    async def _open_socket(self) -> str:
        """Open WS, await connect.challenge, start the read loop → nonce."""
        url = self._ws_url()
        log.info("OpenClaw WS connecting to %s", url)
        self._ws = await websockets.connect(
            url,
            max_size=8 * 1024 * 1024,
            open_timeout=_CONNECT_TIMEOUT,
            ping_timeout=_WS_PING_TIMEOUT,
            close_timeout=_WS_CLOSE_TIMEOUT,
        )
        raw = await asyncio.wait_for(self._ws.recv(), timeout=_CONNECT_TIMEOUT)
        msg = json.loads(raw)
        if not (msg.get("type") == "event"
                and msg.get("event") == "connect.challenge"):
            raise RuntimeError(
                f"expected connect.challenge, got "
                f"{msg.get('type')}/{msg.get('event')}")
        nonce = (msg.get("payload") or {}).get("nonce")
        if not nonce:
            raise RuntimeError("connect.challenge missing nonce")
        self._reader = asyncio.create_task(self._read_loop())
        return nonce

    async def _teardown_socket(self) -> None:
        if self._reader:
            self._reader.cancel()
            with contextlib.suppress(Exception):
                await self._reader
            self._reader = None
        if self._ws is not None:
            with contextlib.suppress(Exception):
                await self._ws.close()
            self._ws = None
        self._connected.clear()

    def _shared_token(self) -> str:
        return (SUPERVISOR.auth_header()
                .get("Authorization", "Bearer ").split(" ", 1)[-1])

    def _connect_params(self, *, role: str, scopes: list[str],
                         auth: dict[str, str], signed_token: str | None,
                         nonce: str) -> dict[str, Any]:
        from app.services import openclaw_device as dev

        params: dict[str, Any] = {
            "minProtocol": PROTOCOL_VERSION,
            "maxProtocol": PROTOCOL_VERSION,
            "client": {
                # cli/cli: a normal operator device client. NOT
                # gateway-client/backend (which OpenClaw self-pairing-skips,
                # so no device token would ever be issued).
                "id": "cli",
                "displayName": "Vance Core",
                "version": f"vance-core/{__version__}",
                "platform": _platform_name(),
                "mode": "cli",
            },
            "caps": ["tool-events"],
            "role": role,
            "auth": auth,
        }
        if scopes:
            params["scopes"] = scopes
        params["device"] = dev.device_block(
            role=role, scopes=scopes, client_id="cli", client_mode="cli",
            nonce=nonce, token=signed_token)
        return params

    async def _send_connect_params(self, params: dict[str, Any]) -> tuple[bool, dict]:
        rid = uuid.uuid4().hex
        fut: asyncio.Future = asyncio.get_event_loop().create_future()
        self._pending[rid] = fut
        await self._ws.send(json.dumps({"type": "req", "id": rid,
                                        "method": "connect", "params": params}))
        # Pairing/bootstrap connects can take longer than a plain handshake
        # (the gateway may hold the connect open during device pairing).
        res = await asyncio.wait_for(fut, timeout=_CONNECT_RES_TIMEOUT)
        if not res.get("ok"):
            return False, (res.get("error") or {})
        return True, (res.get("payload") or {})

    def _finalize_live(self, hello: dict, mode: str) -> bool:
        self._hello = hello
        proto = hello.get("protocol")
        if proto != PROTOCOL_VERSION:
            self._state = "degraded"
            self._detail = f"protocol mismatch (server={proto})"
            return False
        self._connected.set()
        self._state = "live"
        srv = hello.get("server", {})
        self._detail = (f"hello-ok proto={proto} "
                        f"server={srv.get('version','?')} auth={mode}")
        self._device_auth = {"ok": True, "mode": mode}
        log.info("OpenClaw WS connected (%s)", self._detail)
        return True

    async def _handshake(self, strat: str) -> tuple[bool, str]:
        from app.services import openclaw_device as dev

        nonce = await self._open_socket()

        if strat == "device_token":
            tok, scopes = dev.get_operator_token()
            if not tok:
                return False, "device_token: none persisted"
            scopes = scopes or list(dev.OPERATOR_SCOPES)
            params = self._connect_params(
                role="operator", scopes=scopes,
                auth={"deviceToken": tok}, signed_token=tok, nonce=nonce)
            ok, res = await self._send_connect_params(params)
            if not ok:
                msg = str(res.get("message", "")).lower()
                if "pair" in msg or res.get("code") in {
                        "NOT_PAIRED", "device_token_mismatch"}:
                    dev.clear_operator_token()  # stale → re-pair next
                return False, f"device_token: {res.get('message', 'rejected')}"
            return self._finalize_live(res, "device_token"), "device_token"

        if strat == "silent_pair":
            shared = self._shared_token()
            params = self._connect_params(
                role="operator", scopes=list(dev.OPERATOR_SCOPES),
                auth={"token": shared}, signed_token=shared, nonce=nonce)
            ok, res = await self._send_connect_params(params)
            if not ok:
                return False, f"silent_pair: {res.get('message', 'rejected')}"
            t, sc = dev.extract_operator_token(res)
            if t:
                dev.set_operator_token(t, sc or list(dev.OPERATOR_SCOPES))
            return self._finalize_live(res, "silent_pair"), "silent_pair"

        if strat == "bootstrap":
            bt = dev.issue_bootstrap_token()
            params = self._connect_params(
                role="node", scopes=[], auth={"bootstrapToken": bt},
                signed_token=bt, nonce=nonce)
            ok, res = await self._send_connect_params(params)
            if not ok:
                return False, f"bootstrap: {res.get('message', 'rejected')}"
            t, sc = dev.extract_operator_token(res)
            if not t:
                return False, "bootstrap: hello carried no operator token"
            dev.set_operator_token(t, sc or list(dev.OPERATOR_SCOPES))
            await self._teardown_socket()  # node conn ≠ operator; re-connect
            return await self._handshake("device_token")

        return False, f"unknown strategy {strat}"

    # --- frame reader ------------------------------------------------------
    async def _read_loop(self) -> None:
        try:
            async for raw in self._ws:
                try:
                    msg = json.loads(raw)
                except Exception:
                    continue
                mtype = msg.get("type")
                if mtype == "res":
                    fut = self._pending.pop(msg.get("id", ""), None)
                    if fut and not fut.done():
                        fut.set_result(msg)
                elif mtype == "event":
                    self._dispatch_event(msg.get("event", ""), msg.get("payload") or {})
        except (websockets.ConnectionClosed, asyncio.CancelledError):
            pass
        except Exception as exc:  # noqa: BLE001
            log.warning("OpenClaw WS reader stopped: %s", type(exc).__name__)
        finally:
            self._connected.clear()
            if not self._stop:
                self._state = "down"
                self._detail = "ws connection closed"

    def _dispatch_event(self, event: str, payload: dict) -> None:
        for h in self._event_handlers:
            try:
                h(event, payload)
            except Exception:  # noqa: BLE001 — handler isolation
                log.debug("ws event handler error for %s", event)

    # --- request/response --------------------------------------------------
    async def request(
        self, method: str, params: dict | None = None, timeout: float = _REQUEST_TIMEOUT
    ) -> dict[str, Any]:
        """Send a req frame, await its res. Returns {ok,payload?,error?}."""
        if self._ws is None or not self._connected.is_set():
            return {"ok": False, "error": {"code": "not_connected",
                                           "message": "OpenClaw WS not connected"}}
        rid = uuid.uuid4().hex
        fut: asyncio.Future = asyncio.get_event_loop().create_future()
        self._pending[rid] = fut
        try:
            await self._ws.send(json.dumps({"type": "req", "id": rid,
                                            "method": method, "params": params}))
            return await asyncio.wait_for(fut, timeout=timeout)
        except asyncio.TimeoutError:
            self._pending.pop(rid, None)
            return {"ok": False, "error": {"code": "timeout",
                                           "message": f"{method} timed out"}}
        except Exception as exc:  # noqa: BLE001
            self._pending.pop(rid, None)
            return {"ok": False, "error": {"code": "ws_error",
                                           "message": type(exc).__name__}}

    # --- convenience methods (OPENCLAW_CAPABILITY_MAP §2) ------------------
    async def health(self) -> dict[str, Any]:
        return await self.request("health", {}, timeout=8.0)

    async def gateway_status(self) -> dict[str, Any]:
        return await self.request("status", {}, timeout=8.0)

    async def tools_catalog(self) -> dict[str, Any]:
        return await self.request("tools.catalog", {}, timeout=10.0)

    async def tools_effective(self) -> dict[str, Any]:
        return await self.request("tools.effective", {}, timeout=10.0)

    async def node_list(self) -> dict[str, Any]:
        return await self.request("node.list", {}, timeout=8.0)

    async def sessions_list(self) -> dict[str, Any]:
        return await self.request("sessions.list", {}, timeout=8.0)

    async def models_list(self) -> dict[str, Any]:
        return await self.request("models.list", {}, timeout=8.0)

    async def pending_approvals(self) -> dict[str, Any]:
        return await self.request("exec.approval.list", {}, timeout=8.0)

    async def resolve_approval(self, approval_id: str, approved: bool, reason: str) -> dict:
        return await self.request(
            "exec.approval.resolve",
            {"approvalId": approval_id, "decision": "approve" if approved else "deny",
             "reason": reason},
            timeout=10.0,
        )


def _platform_name() -> str:
    sysname = platform.system().lower()
    return {"windows": "win32", "darwin": "darwin", "linux": "linux"}.get(sysname, sysname)


OPENCLAW_WS = OpenClawWsClient()
