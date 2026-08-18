"""Ollama local-model provider adapter (P6.3 scaffold — disabled by default).

The adapter is ACTIVE only when ``VANCE_PROVIDER_OLLAMA_ENABLED`` is truthy.

Behavior contract (no runtime change by default):
  * **Flag OFF (default):** makes NO network call, `reachable()` is False without
    probing, `complete()` returns an honest `ollama_disabled`. Ollama stays a
    non-routed candidate → the resolved execution provider remains OpenClaw.
  * **Flag ON, daemon unreachable:** honest `reachable=False`; `complete()`
    returns `ollama_unreachable`. Still NOT routed → OpenClaw resolved.
  * **Flag ON, daemon reachable:** `reachable=True` and `complete()` can run a
    real local generation — BUT the adapter is still reported `enabled=False`
    for ROUTING (live routing into the task engine is the next slice), so the
    resolved execution provider is unchanged.

Ollama needs no API key — there is no secret to read or emit. The reachability
probe is lazy, cached, and never throws.
"""

from __future__ import annotations

import json
import os
import urllib.request
from typing import Any

from app.services.model_provider import Provider, ProviderInfo, ProviderKind

_DEFAULT_HOST = "http://127.0.0.1:11434"
# Preferred small/local default model names per tier (used only if present locally).
_TIER_MODELS = {"T0": None, "T1": "llama3.2", "T2": "llama3.1:8b"}

# Lazy probe cache: {"host": str, "reachable": bool}. Reset via _reset_probe_cache.
_probe_cache: dict[str, Any] | None = None
# Lazy model-tag cache: {"host": str, "models": list[str]}.
_tags_cache: dict[str, Any] | None = None


def enabled() -> bool:
    from app.config import provider_ollama_enabled
    return provider_ollama_enabled()


def host() -> str:
    return (os.environ.get("OLLAMA_HOST") or _DEFAULT_HOST).strip()


def host_configured() -> bool:
    """Whether OLLAMA_HOST is explicitly set — a boolean only, never the value."""
    return bool(os.environ.get("OLLAMA_HOST"))


def _reset_probe_cache() -> None:
    """Test/diagnostics helper — clear the cached reachability + tag results."""
    global _probe_cache, _tags_cache
    _probe_cache = None
    _tags_cache = None


def usable_models(*, force: bool = False) -> list[str]:
    """Locally-available model names (from `/api/tags`), lazily cached. Returns
    [] when the adapter is disabled (no network) or the daemon is unreachable —
    never throws."""
    global _tags_cache
    if not enabled():
        return []
    h = host()
    if (not force) and _tags_cache is not None and _tags_cache.get("host") == h:
        return list(_tags_cache.get("models", []))
    models: list[str] = []
    try:
        req = urllib.request.Request(h.rstrip("/") + "/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=1.5) as resp:  # noqa: S310 local
            data = json.loads(resp.read().decode("utf-8", "replace"))
        for m in (data.get("models") or []):
            name = m.get("name") or m.get("model")
            if isinstance(name, str) and name:
                models.append(name)
    except Exception:  # noqa: BLE001 — empty list is the honest "no models" answer
        models = []
    _tags_cache = {"host": h, "models": models}
    return list(models)


def supports(model: str | None) -> bool:
    """Whether `model` is available locally. Accepts a bare name (matches any
    tag, e.g. 'llama3.2' matches 'llama3.2:latest')."""
    if not model:
        return False
    have = usable_models()
    if model in have:
        return True
    base = model.split(":", 1)[0]
    return any(m == model or m.split(":", 1)[0] == base for m in have)


def supports_tools(model: str | None) -> bool:
    """Best-effort, CONSERVATIVE tool-support detection via `/api/show`
    capabilities. Returns False on any uncertainty (honest default). Vance does
    NOT route tool/agentic intents to Ollama in this slice — only text — so a
    False here never blocks the eligible text path."""
    if not (enabled() and model and supports(model)):
        return False
    try:
        body = json.dumps({"model": model}).encode("utf-8")
        req = urllib.request.Request(host().rstrip("/") + "/api/show", data=body,
                                     headers={"Content-Type": "application/json"},
                                     method="POST")
        with urllib.request.urlopen(req, timeout=1.5) as resp:  # noqa: S310 local
            data = json.loads(resp.read().decode("utf-8", "replace"))
        caps = data.get("capabilities") or []
        return "tools" in caps
    except Exception:  # noqa: BLE001
        return False


def model_for_tier_available(tier: str) -> str | None:
    """The concrete local model Vance would use for `tier`, or None if none is
    usable. Prefers the configured per-tier default; else the first local model."""
    if not (enabled() and reachable()):
        return None
    have = usable_models()
    if not have:
        return None
    pref = _TIER_MODELS.get(tier)
    if pref and supports(pref):
        # return the exact local tag for the preferred base
        for m in have:
            if m == pref or m.split(":", 1)[0] == pref.split(":", 1)[0]:
                return m
    return have[0]


def reachable(*, force: bool = False) -> bool:
    """Lazy + cached reachability probe. NEVER probes (no network) unless the
    adapter is enabled. Never throws — any failure → False."""
    global _probe_cache
    if not enabled():
        return False
    h = host()
    if (not force) and _probe_cache is not None and _probe_cache.get("host") == h:
        return bool(_probe_cache.get("reachable"))
    ok = False
    try:
        req = urllib.request.Request(h.rstrip("/") + "/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=1.0) as resp:  # noqa: S310 local
            ok = 200 <= getattr(resp, "status", 200) < 500
    except Exception:  # noqa: BLE001 — unreachable is a normal, honest outcome
        ok = False
    _probe_cache = {"host": h, "reachable": ok}
    return ok


class OllamaProvider:
    """Implements the `ModelProvider` protocol (info / model_for_tier / complete)."""

    name = Provider.OLLAMA
    kind = ProviderKind.LOCAL

    def info(self) -> ProviderInfo:
        active = enabled()
        rch = reachable() if active else False
        models = usable_models() if (active and rch) else []
        # AVAILABLE only when opted in (flag) AND reachable AND a local model
        # exists. Routing is still restricted to LOW-RISK TEXT intents — the
        # route layer passes local_eligible only for those, so non-text routes
        # never resolve to Ollama even when available.
        available = bool(active and rch and models)
        if not active:
            note = "local/eco adapter — disabled (flag off); no network"
        elif not rch:
            note = "local/eco adapter active but daemon unreachable — OpenClaw fallback"
        elif not models:
            note = "local/eco adapter reachable but no local models — pull one (e.g. `ollama pull llama3.2`)"
        else:
            note = (f"local/eco adapter live — {len(models)} model(s); routed for "
                    f"eligible low-risk text only, OpenClaw fallback on error")
        return ProviderInfo(
            Provider.OLLAMA, ProviderKind.LOCAL,
            enabled=active,          # opted in to routing (eligible text routes)
            configured=active,       # the opt-in flag is the prerequisite
            available=available,     # flag + reachable + a usable local model
            requires_secret=False,
            note=note,
        )

    def model_for_tier(self, tier: str) -> str | None:
        return _TIER_MODELS.get(tier)

    def complete(self, request: dict[str, Any]) -> dict[str, Any]:
        """Run a local TEXT completion — REACHABLE ONLY when the adapter is
        enabled. Honest by construction: disabled/unreachable/no-model return
        structured failures and NEVER fabricate output. Uses `/api/chat` (the
        correct surface for text + optional JSON `format`), non-streaming, with
        `think` off for cheap eco intents. No secret needed."""
        if not enabled():
            return {"ok": False, "reason": "ollama_disabled", "provider": "ollama",
                    "detail": "VANCE_PROVIDER_OLLAMA_ENABLED is off"}
        if not reachable():
            return {"ok": False, "reason": "ollama_unreachable", "provider": "ollama",
                    "detail": "no reachable Ollama daemon"}
        model = (request.get("model")
                 or model_for_tier_available(request.get("tier", "T1"))
                 or self.model_for_tier(request.get("tier", "T1")))
        if not model or not supports(model):
            return {"ok": False, "reason": "ollama_no_model", "provider": "ollama",
                    "detail": "requested/tier model not available locally"}
        prompt = str(request.get("prompt", ""))
        system = request.get("system")
        messages = ([{"role": "system", "content": str(system)}] if system else []) \
            + [{"role": "user", "content": prompt}]
        payload: dict[str, Any] = {"model": model, "messages": messages,
                                   "stream": False, "think": False}
        if request.get("format"):  # JSON-schema-constrained structured output
            payload["format"] = request["format"]
        try:
            body = json.dumps(payload).encode("utf-8")
            req = urllib.request.Request(
                host().rstrip("/") + "/api/chat", data=body,
                headers={"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(  # noqa: S310 local daemon
                    req, timeout=float(request.get("timeout_s", 30))) as resp:
                data = json.loads(resp.read().decode("utf-8", "replace"))
            text = ((data.get("message") or {}).get("content")
                    if isinstance(data.get("message"), dict) else "") or ""
            return {"ok": True, "provider": "ollama", "model": model,
                    "text": text, "done": bool(data.get("done", True)),
                    "eval_count": data.get("eval_count"),
                    "prompt_eval_count": data.get("prompt_eval_count")}
        except Exception as exc:  # noqa: BLE001 — never throw into the caller
            return {"ok": False, "reason": "ollama_error", "provider": "ollama",
                    "detail": type(exc).__name__}


# Module-level singleton (cheap; holds no state beyond the shared probe cache).
OLLAMA_PROVIDER = OllamaProvider()


def status() -> dict[str, Any]:
    """Diagnostics view — secret-free. `host_configured` is a boolean only; the
    host URL is never emitted. `reachable` is probed only when enabled."""
    active = enabled()
    rch = reachable() if active else False
    models = usable_models() if (active and rch) else []
    return {
        "adapter": "ollama",
        "kind": "local",
        "enabled_flag": active,              # VANCE_PROVIDER_OLLAMA_ENABLED
        "host_configured": host_configured(),  # boolean — never the URL
        "reachable": rch,
        "available": bool(active and rch and models),
        "usable_models": models,             # names only — no host, no secret
        "model_count": len(models),
        "t1_model": model_for_tier_available("T1") if (active and rch) else None,
        "routed_intents": "low-risk text only (summarize/plan/extract)",
        "fallback": "openclaw",
        "note": ("enable the flag + reach a local daemon with a pulled model to "
                 "make it available; routes eligible low-risk text only"),
    }
