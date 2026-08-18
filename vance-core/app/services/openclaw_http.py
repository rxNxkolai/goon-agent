"""OpenClaw HTTP client — INTERNAL ONLY (OPENCLAW_CAPABILITY_MAP §3).

Wraps the gateway's HTTP compat surface (`/v1/*`, `/tools/invoke`,
`/healthz`, `/readyz`). The shared-secret bearer used here is full
operator + owner power: it is supplied by `SUPERVISOR.auth_header()`,
never read from a request, never logged (the secret_redactor filter also
scrubs it), and NEVER returned to or proxied for the frontend.

Every call returns a stable `OpenClawResult` so callers never see raw
httpx exceptions or upstream bodies leaking secrets.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Any

import httpx

from app.config import openclaw_disabled
from app.services.openclaw_supervisor import SUPERVISOR

log = logging.getLogger("vance-core.openclaw.http")

_RETRYABLE_STATUS = {502, 503, 504}
_MAX_RETRIES = 2
_DEFAULT_TIMEOUT = 30.0


@dataclass
class OpenClawResult:
    ok: bool
    status_code: int
    data: Any | None = None
    error: str | None = None
    latency_ms: float = 0.0

    def as_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "status_code": self.status_code,
            "data": self.data,
            "error": self.error,
            "latency_ms": round(self.latency_ms, 1),
        }


class OpenClawHttpClient:
    def __init__(self, timeout: float = _DEFAULT_TIMEOUT) -> None:
        self._timeout = timeout

    @property
    def base_url(self) -> str:
        return SUPERVISOR.base_url

    def _headers(self) -> dict[str, str]:
        # auth_header() is INTERNAL — the gateway operator secret. Never
        # surface this dict to any frontend-facing response.
        h = {"Content-Type": "application/json"}
        h.update(SUPERVISOR.auth_header())
        return h

    async def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        authed: bool = True,
        timeout: float | None = None,
    ) -> OpenClawResult:
        if openclaw_disabled():
            return OpenClawResult(False, 0, None, "openclaw disabled (VANCE_DISABLE_OPENCLAW)", 0.0)
        url = f"{self.base_url}{path}"
        headers = self._headers() if authed else {"Content-Type": "application/json"}
        attempt = 0
        started = time.perf_counter()
        while True:
            attempt += 1
            try:
                async with httpx.AsyncClient(timeout=timeout or self._timeout) as c:
                    resp = await c.request(method, url, json=json_body, headers=headers)
                latency = (time.perf_counter() - started) * 1000.0
                if resp.status_code in _RETRYABLE_STATUS and attempt <= _MAX_RETRIES:
                    await asyncio.sleep(0.4 * attempt)
                    continue
                body: Any
                try:
                    body = resp.json()
                except Exception:
                    body = {"raw": resp.text[:500]}
                if 200 <= resp.status_code < 300:
                    return OpenClawResult(True, resp.status_code, body, None, latency)
                # Normalize the error WITHOUT echoing auth/secret material.
                err = _safe_error(body) or f"http {resp.status_code}"
                return OpenClawResult(False, resp.status_code, body, err, latency)
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                if attempt <= _MAX_RETRIES:
                    await asyncio.sleep(0.4 * attempt)
                    continue
                latency = (time.perf_counter() - started) * 1000.0
                log.warning("openclaw http connect failed: %s", type(exc).__name__)
                return OpenClawResult(False, 0, None, "gateway unreachable", latency)
            except httpx.HTTPError as exc:
                latency = (time.perf_counter() - started) * 1000.0
                log.warning("openclaw http error: %s", type(exc).__name__)
                return OpenClawResult(False, 0, None, f"http_error:{type(exc).__name__}", latency)

    # --- probes (public on gateway, no auth) -------------------------------
    async def healthz(self) -> OpenClawResult:
        return await self._request("GET", "/healthz", authed=False, timeout=5.0)

    async def readyz(self) -> OpenClawResult:
        return await self._request("GET", "/readyz", timeout=5.0)

    async def status(self) -> dict[str, Any]:
        live = await self.healthz()
        ready = await self.readyz() if live.ok else None
        return {
            "base_url": self.base_url,
            "healthz_ok": live.ok,
            "readyz_ok": bool(ready and ready.ok),
            "latency_ms": round(live.latency_ms, 1),
            "error": live.error,
        }

    # --- compat surface (INTERNAL — never proxied raw) ---------------------
    async def models(self) -> OpenClawResult:
        return await self._request("GET", "/v1/models")

    async def responses(self, payload: dict[str, Any]) -> OpenClawResult:
        return await self._request("POST", "/v1/responses", json_body=payload, timeout=120.0)

    async def chat_completions(self, payload: dict[str, Any]) -> OpenClawResult:
        return await self._request(
            "POST", "/v1/chat/completions", json_body=payload, timeout=120.0
        )

    async def embeddings(self, payload: dict[str, Any]) -> OpenClawResult:
        return await self._request("POST", "/v1/embeddings", json_body=payload)

    async def tools_invoke(
        self,
        tool: str,
        args: dict[str, Any] | None = None,
        *,
        action: str | None = None,
        session_key: str | None = None,
    ) -> OpenClawResult:
        """Deterministic single-tool invoke (owner power). INTERNAL ONLY."""
        body: dict[str, Any] = {"tool": tool, "args": args or {}}
        if action:
            body["action"] = action
        if session_key:
            body["sessionKey"] = session_key
        return await self._request("POST", "/tools/invoke", json_body=body, timeout=90.0)


def _safe_error(body: Any) -> str | None:
    """Extract a human error message without leaking secrets/headers."""
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict):
            msg = err.get("message") or err.get("type")
            if isinstance(msg, str):
                return msg[:300]
        if isinstance(err, str):
            return err[:300]
        msg = body.get("message")
        if isinstance(msg, str):
            return msg[:300]
    return None


OPENCLAW_HTTP = OpenClawHttpClient()
