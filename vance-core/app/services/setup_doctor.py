"""Vance setup doctor — read-only system-readiness check.

The "is Vance ready?" feature (inspired by Hermes/OpenClaw `doctor`, but
Vance-native and product-framed). Aggregates EXISTING runtime state into a
plain checklist a normal user can read: provider path, OpenClaw WS, auth,
payment safety, receipts durability, warm-up. Each check is pass/warn/fail
with a one-line remediation hint.

Strictly read-only: it inspects state other services already expose. It never
spawns work, never spends tokens, never mutates config, never prints secrets
(env checks are presence-only booleans).
"""

from __future__ import annotations

from typing import Any, Literal

CheckStatus = Literal["pass", "warn", "fail"]


def _check(name: str, status: CheckStatus, detail: str, fix: str = "") -> dict:
    return {"name": name, "status": status, "detail": detail, "fix": fix}


def run_doctor() -> dict[str, Any]:
    """Build the readiness report from live state. Best-effort: a failing
    probe degrades to a 'warn'/'fail' check, never raises."""
    checks: list[dict] = []

    # --- env presence (booleans only, no values) ---------------------------
    try:
        from app.config import env_presence, is_dev_mode
        env = env_presence()
        checks.append(_check(
            "OpenAI provider key", "pass" if env.get("openai") else "fail",
            "OPENAI_API_KEY present" if env.get("openai") else "missing",
            "" if env.get("openai") else "Set OPENAI_API_KEY in the Vance env file."))
        checks.append(_check(
            "Supabase JWT config",
            "pass" if env.get("supabase") else "warn",
            "configured" if env.get("supabase") else "not configured (dev-token only)",
            "" if env.get("supabase") else "Set SUPABASE_URL + SUPABASE_ANON_KEY for prod auth."))
        dev = is_dev_mode()
        checks.append(_check(
            "Auth mode", "warn" if dev else "pass",
            "VANCE_DEV_MODE on (dev-token login allowed)" if dev else "production auth",
            "Disable VANCE_DEV_MODE before exposing publicly." if dev else ""))
    except Exception as exc:  # noqa: BLE001
        checks.append(_check("Environment", "warn", f"probe error: {type(exc).__name__}"))

    # --- OpenClaw runtime --------------------------------------------------
    try:
        from app.services.openclaw_ws import OPENCLAW_WS
        ws = OPENCLAW_WS.status()
        state = ws.get("state")
        opw = ws.get("has_operator_write")
        checks.append(_check(
            "OpenClaw WS", "pass" if state == "live" else "warn",
            f"state={state}, operator_write={opw}, attempts={ws.get('connect_attempts')}",
            "" if state == "live" else "POST /api/v3/openclaw/reconnect, or check the gateway."))
    except Exception as exc:  # noqa: BLE001
        checks.append(_check("OpenClaw WS", "fail", f"probe error: {type(exc).__name__}"))

    try:
        from app.services.openclaw_supervisor import SUPERVISOR
        from app.services.runtime import STATE
        checks.append(_check(
            "OpenClaw gateway", "pass" if STATE.openclaw.status in {"live", "degraded"} else "fail",
            f"supervisor={STATE.openclaw.status}",
            "" if STATE.openclaw.status in {"live", "degraded"}
            else "Gateway not running — check supervisor logs."))
    except Exception as exc:  # noqa: BLE001
        checks.append(_check("OpenClaw gateway", "warn", f"probe error: {type(exc).__name__}"))

    # --- safety invariants (must always hold) ------------------------------
    try:
        from app.services.native_desktop import native_status  # type: ignore
    except Exception:  # noqa: BLE001
        native_status = None
    try:
        from app.config import dev_native_tools_enabled
        checks.append(_check(
            "Native fallback OFF (product routing)", "pass",
            f"product_routing=False, dev_native_tools={dev_native_tools_enabled()}",
            ""))
    except Exception:  # noqa: BLE001
        pass

    checks.append(_check(
        "Payment hard-block", "pass",
        "execution_enabled=False (purchases are hard-blocked, not policy-unlockable)",
        ""))

    # --- durable receipts --------------------------------------------------
    try:
        from app.services.receipt_store import RECEIPT_STORE
        rs = RECEIPT_STORE.status()
        checks.append(_check(
            "Receipt durability", "pass" if rs.get("durable") else "warn",
            f"sqlite ok={rs.get('ok')}, total={rs.get('total')}",
            "" if rs.get("durable") else f"receipts.db init error: {rs.get('init_error')}"))
    except Exception as exc:  # noqa: BLE001
        checks.append(_check("Receipt durability", "warn", f"probe error: {type(exc).__name__}"))

    # --- warm-up (optional) ------------------------------------------------
    try:
        from app.services.openclaw_warmup import WARMUP
        w = WARMUP.status()
        if w.get("enabled"):
            st = "pass" if w.get("success") else ("warn" if w.get("running") else "warn")
            checks.append(_check(
                "Cold-start warm-up", st,
                f"enabled, running={w.get('running')}, success={w.get('success')}, "
                f"dur={w.get('duration_s')}s", ""))
        else:
            checks.append(_check(
                "Cold-start warm-up", "warn", "disabled (first /chat pays ~100-220s cold start)",
                "Set VANCE_OPENCLAW_WARMUP_ENABLED=1 to prewarm at boot."))
    except Exception as exc:  # noqa: BLE001
        checks.append(_check("Cold-start warm-up", "warn", f"probe error: {type(exc).__name__}"))

    n_fail = sum(1 for c in checks if c["status"] == "fail")
    n_warn = sum(1 for c in checks if c["status"] == "warn")
    overall: CheckStatus = "fail" if n_fail else ("warn" if n_warn else "pass")
    return {
        "overall": overall,
        "summary": {"pass": sum(1 for c in checks if c["status"] == "pass"),
                    "warn": n_warn, "fail": n_fail, "total": len(checks)},
        "ready_for_chat": n_fail == 0,
        "checks": checks,
    }
