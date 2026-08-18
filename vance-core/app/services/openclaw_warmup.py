"""OpenClaw cold-start warm-up — DEV/opt-in, flag-gated, background-only.

The OpenClaw embedded runner pays a large (~130s) pre-prompt bootstrap on its
FIRST turn after a gateway spawn (context build, memory, auth resolution). That
cost otherwise lands on the user's first `/chat`. When
`VANCE_OPENCLAW_WARMUP_ENABLED` is truthy, Vance issues ONE minimal,
fixed, non-risky embedded turn in the background after gateway-ready so the
bootstrap is paid once at boot instead.

Hard guarantees:
  * DISABLED by default — zero token spend, zero work unless explicitly enabled.
  * Never blocks app boot or diagnostics (runs in a detached background task).
  * Runs at most once per process/gateway-spawn (idempotent `schedule()`).
  * Fixed minimal prompt ("Reply with OK.") — no payment/send/delete verbs.
  * Goes through the normal OpenClaw session runner (no duplicate logic) but
    NOT through task_engine — so it creates NO user task and NO user receipt.
  * Honest status — never reports success without a real provider reply.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

log = logging.getLogger("vance-core.openclaw.warmup")

_WS_WAIT_POLL_S = 3.0


class OpenClawWarmup:
    def __init__(self) -> None:
        self._scheduled = False
        self._task: asyncio.Task | None = None
        self._status: dict[str, Any] = {
            "enabled": False,
            "attempted": False,
            "running": False,
            "success": None,
            "started_at": None,
            "finished_at": None,
            "duration_s": None,
            "provider_reply_observed": None,
            "error": None,
        }

    def status(self) -> dict[str, Any]:
        from app.config import openclaw_warmup_enabled
        s = dict(self._status)
        # `enabled` reflects current config truth even before scheduling.
        s["enabled"] = openclaw_warmup_enabled()
        return s

    def schedule(self) -> None:
        """Idempotent. If enabled, fire the warm-up in a detached background
        task. Returns immediately — never blocks the caller (app startup)."""
        from app.config import openclaw_disabled, openclaw_warmup_enabled

        self._status["enabled"] = openclaw_warmup_enabled()
        if not openclaw_warmup_enabled():
            return  # disabled by default → no work, no token spend
        if openclaw_disabled():
            self._status["error"] = "openclaw disabled"
            return
        if self._scheduled:
            return  # at most once per process/gateway spawn
        self._scheduled = True
        self._status["attempted"] = True
        try:
            self._task = asyncio.create_task(self._run())
        except RuntimeError:
            # No running loop (shouldn't happen in the FastAPI startup hook).
            self._scheduled = False
            self._status["attempted"] = False
            self._status["error"] = "no event loop"

    async def _run(self) -> None:
        from app.config import (openclaw_warmup_prompt,
                                openclaw_warmup_timeout_s)
        from app.services.openclaw_session import OPENCLAW_SESSION
        from app.services.openclaw_ws import OPENCLAW_WS

        self._status["running"] = True
        self._status["started_at"] = time.time()
        t0 = time.monotonic()
        timeout_s = openclaw_warmup_timeout_s()
        try:
            # Wait (bounded) for the WS to become live before issuing the turn.
            deadline = time.monotonic() + timeout_s
            while OPENCLAW_WS.state != "live":
                if time.monotonic() > deadline:
                    raise TimeoutError("ws not live within warmup timeout")
                await asyncio.sleep(_WS_WAIT_POLL_S)

            task_id = f"warmup-{int(self._status['started_at'])}"
            key, msg = await OPENCLAW_SESSION.create_session(
                task_id, label="vance-warmup")
            if key is None:
                raise RuntimeError(f"create_session failed: {msg}")
            run = await OPENCLAW_SESSION.run(key, openclaw_warmup_prompt())
            self._status["provider_reply_observed"] = bool(
                run.provider_reply_observed)
            # Honest: success only when a real provider reply was observed and
            # no abort signature was matched.
            self._status["success"] = bool(
                run.provider_reply_observed and not run.abort_signature)
            if not self._status["success"]:
                self._status["error"] = (run.error or run.abort_signature
                                         or "no provider reply")
            log.info("OpenClaw warm-up done success=%s reply=%s dur=%.1fs",
                     self._status["success"], run.provider_reply_observed,
                     time.monotonic() - t0)
        except Exception as exc:  # noqa: BLE001 — warm-up is best-effort
            self._status["success"] = False
            self._status["error"] = f"{type(exc).__name__}: {exc}"[:200]
            log.warning("OpenClaw warm-up failed: %s", self._status["error"])
        finally:
            self._status["running"] = False
            self._status["finished_at"] = time.time()
            self._status["duration_s"] = round(time.monotonic() - t0, 1)


WARMUP = OpenClawWarmup()
