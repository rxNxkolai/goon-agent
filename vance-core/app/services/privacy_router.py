"""Privacy router — bridges classifier → resolver → approval; owns diagnostics.

Layers privacy-aware local routing ON TOP of the existing safety stack (it never
weakens the payment hard-block — payment classification still wins upstream).
Default-off: when `VANCE_PRIVACY_ROUTING_ENABLED` is OFF, `enforce_for_task`
returns None immediately and the task path is byte-identical to today.

Honest by construction:
  * highly_sensitive / forbid_cloud (secrets) with no capable local model →
    HARD refuse (like payment_blocked). The cloud-fallback approval path is NOT
    offered for forbid_cloud — it is a hard local-only block.
  * private / highly_sensitive with no local model and policy=='approve' →
    create an EXPLICIT approval (never auto-approved); approve→proceed,
    deny/expire→refuse. policy=='block' (default) → refuse honestly.
  * Never silent cloud fallback for private/highly_sensitive: if classified
    private+ and no capable local model and policy=='block', the task refuses
    rather than falling through to OpenClaw.
  * Content-free everywhere: only enums/booleans/reason-tags are persisted to
    state_json, logged, or surfaced in diagnostics — never the prompt text.
"""

from __future__ import annotations

import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from app.services.privacy_classifier import (
    PrivacyDecision,
    PrivacyLevel,
    classify_privacy,
)
from app.services.privacy_classifier import _note_classification

# Levels that require local-only handling (cannot silently use cloud).
_LOCAL_REQUIRED_LEVELS = {PrivacyLevel.PRIVATE, PrivacyLevel.HIGHLY_SENSITIVE}

# Bounded, content-free recent ledger (counts only).
_RECENT: deque[dict[str, Any]] = deque(maxlen=50)
_LOCK = threading.RLock()


def capable_local_available(tier: str = "T1") -> bool:
    """Whether a capable local model is available for `tier`. Reuses the cached
    Ollama probe (no new probing). True only when flag on + reachable + a usable
    tier model exists."""
    try:
        from app.services.providers.ollama_provider import (
            OLLAMA_PROVIDER,
            model_for_tier_available,
        )
        if not OLLAMA_PROVIDER.info().available:
            return False
        return bool(model_for_tier_available(tier))
    except Exception:  # noqa: BLE001 — unavailable is the honest default
        return False


@dataclass
class PrivacyRouting:
    decision: PrivacyDecision
    provider_selected: str          # "ollama" | "openclaw" | "none"
    local_required: bool
    cloud_fallback_needed: bool     # private/highly_sensitive + no local + policy=="approve"
    blocked: bool                   # refused: cloud forbidden / not allowed and no local
    reason: str
    enabled: bool = True
    cloud_fallback_approved: bool = False
    approval_id: str | None = None
    # Filled when an approval is needed but not yet resolved.
    needs_approval: bool = field(default=False)

    @property
    def level(self) -> PrivacyLevel:
        return self.decision.level


def _record(routing: PrivacyRouting) -> None:
    with _LOCK:
        _RECENT.append({
            "ts": time.time(),
            "level": routing.level.value,
            "provider_selected": routing.provider_selected,
            "blocked": routing.blocked,
            "cloud_fallback_needed": routing.cloud_fallback_needed,
            "cloud_fallback_approved": routing.cloud_fallback_approved,
            "secrets_detected": routing.decision.secrets_detected,
        })


def plan_privacy_route(message: str, *, mode: str = "default",
                       tier: str = "T1") -> PrivacyRouting:
    """Decide local / cloud / approval-gated / hard-block. NO content stored.

    This is a pure decision (no approval is created here — that is the async
    `enforce_for_task` hook's job). It tells the caller what must happen.
    """
    decision = classify_privacy(message, mode=mode)
    _note_classification(decision)

    level = decision.level
    has_local = capable_local_available(tier)

    # public/normal → unconstrained (cloud OK), no privacy requirement.
    if level not in _LOCAL_REQUIRED_LEVELS:
        return PrivacyRouting(
            decision=decision, provider_selected="openclaw",
            local_required=False, cloud_fallback_needed=False, blocked=False,
            reason="privacy_level_not_restricted")

    # private / highly_sensitive: local-only is the goal.
    if has_local:
        return PrivacyRouting(
            decision=decision, provider_selected="ollama",
            local_required=True, cloud_fallback_needed=False, blocked=False,
            reason="routed_local")

    # No capable local model.
    if decision.forbid_cloud:
        # Secrets/credentials — HARD local-only block, approval NOT offered.
        return PrivacyRouting(
            decision=decision, provider_selected="none",
            local_required=True, cloud_fallback_needed=False, blocked=True,
            reason="privacy_blocked_secrets_no_local")

    # private / highly_sensitive without secrets → policy decides.
    try:
        from app.config import privacy_cloud_fallback_policy
        policy = privacy_cloud_fallback_policy()
    except Exception:  # noqa: BLE001
        policy = "block"

    if policy == "approve":
        return PrivacyRouting(
            decision=decision, provider_selected="none",
            local_required=True, cloud_fallback_needed=True, blocked=False,
            needs_approval=True,
            reason="privacy_cloud_fallback_requires_approval")

    # policy == "block" (default) → refuse honestly, never silent cloud fallback.
    return PrivacyRouting(
        decision=decision, provider_selected="none",
        local_required=True, cloud_fallback_needed=False, blocked=True,
        reason="privacy_blocked_no_local_provider")


def to_state(routing: PrivacyRouting) -> dict[str, Any]:
    """The privacy_* keys persisted to task.state_json (content-free)."""
    d = routing.decision
    return {
        "privacy_level": d.level.value,
        "privacy_reasons": list(d.reasons),
        "privacy_provider": routing.provider_selected,
        "privacy_local_required": bool(routing.local_required),
        "privacy_cloud_fallback_approved": bool(routing.cloud_fallback_approved),
        "privacy_blocked": bool(routing.blocked),
        "privacy_secrets_detected": bool(d.secrets_detected),
        "privacy_forbid_cloud": bool(d.forbid_cloud),
    }


async def enforce_for_task(task_id: str, request_id: str, message: str, *,
                           mode: str = "default") -> PrivacyRouting | None:
    """Task-engine hook. Returns None when privacy routing is disabled (→ the
    existing path is untouched). Otherwise classifies, gates, optionally
    requests+awaits a cloud-fallback approval, persists content-free privacy_*
    into task.state_json, emits events, and returns the final routing.

    The caller (task_engine._run) inspects `.blocked` / `.cloud_fallback_approved`
    to refuse or proceed. This keeps the enforcement in the task engine (not
    silently inside model_router.route).
    """
    try:
        from app.config import privacy_routing_enabled
        if not privacy_routing_enabled():
            return None
    except Exception:  # noqa: BLE001
        return None

    from app.services import approval_engine
    from app.services.task_store import TASK_STORE
    from app.streaming.hub import HUB

    routing = plan_privacy_route(message, mode=mode)

    async def _emit(kind: str, **payload: Any) -> None:
        await HUB.publish(kind, request_id, payload, task_id=task_id)

    def _merge_state(extra: dict[str, Any]) -> None:
        t = TASK_STORE.get(task_id)
        base = dict(t.state_json) if (t and t.state_json) else {}
        base.update(to_state(routing))
        base.update(extra)
        TASK_STORE.update(task_id, state_json=base)

    # Surface the (content-free) classification.
    await _emit("privacy_classified",
                summary=f"privacy={routing.level.value} provider={routing.provider_selected}",
                metadata={"task_id": task_id, "privacy_level": routing.level.value,
                          "reasons": list(routing.decision.reasons),
                          "secrets_detected": routing.decision.secrets_detected,
                          "forbid_cloud": routing.decision.forbid_cloud,
                          "provider_selected": routing.provider_selected})
    TASK_STORE.add_log(
        task_id, "info",
        f"privacy routing: level={routing.level.value} "
        f"provider={routing.provider_selected} "
        f"reasons=[{', '.join(routing.decision.reasons)}]")

    # Not restricted (public/normal) OR served locally → proceed.
    if not routing.local_required or routing.provider_selected == "ollama":
        _merge_state({})
        _record(routing)
        return routing

    # No local + cloud-fallback approval required (private, policy=approve).
    if routing.needs_approval and routing.cloud_fallback_needed:
        appr = approval_engine.request_approval(
            task_id=task_id,
            action_type="privacy_cloud_fallback",
            title="Approve: send private work to the cloud",
            summary=(f"No local model is available for this {routing.level.value} "
                     f"request. Vance will NOT use the cloud without your "
                     f"approval. Approve to proceed via the cloud (OpenClaw), "
                     f"or deny to keep it local-only (refused)."),
            reason="privacy_cloud_fallback",
            risk_level="high",
            data_involved=routing.level.value,
            proposed_payload={"privacy_level": routing.level.value,
                              "reasons": list(routing.decision.reasons)},
        )
        routing.approval_id = appr.id
        _merge_state({"privacy_approval_id": appr.id})
        TASK_STORE.update(task_id, status="waiting_approval",
                          status_reason="awaiting_privacy_approval",
                          requires_approval=True)
        TASK_STORE.add_log(task_id, "warn",
                           "privacy cloud-fallback paused for approval",
                           {"approval_id": appr.id})
        await _emit("approval_required", summary=appr.summary, risk="high",
                    status="waiting_approval",
                    metadata={"task_id": task_id, "approval_id": appr.id,
                              "risk_level": "high",
                              "action_type": "privacy_cloud_fallback",
                              "title": appr.title, "summary": appr.summary})

        decision, note = await approval_engine.wait_for_decision(appr.id)
        await _emit("approval_resolved", summary=f"approval {decision}",
                    metadata={"task_id": task_id, "approval_id": appr.id,
                              "status": decision, "decision": decision})

        if decision == "approved":
            routing.cloud_fallback_approved = True
            routing.blocked = False
            routing.provider_selected = "openclaw"
            routing.reason = "privacy_cloud_fallback_approved"
            _merge_state({"privacy_approval_id": appr.id})
            TASK_STORE.add_log(task_id, "info",
                               "privacy cloud-fallback APPROVED — proceeding via cloud")
        else:
            routing.blocked = True
            routing.provider_selected = "none"
            routing.reason = f"privacy_cloud_fallback_{decision}"
            _merge_state({"privacy_approval_id": appr.id,
                          "privacy_blocked": True})
        _record(routing)
        return routing

    # No local + (forbid_cloud OR policy=block) → hard refuse.
    _merge_state({})
    _record(routing)
    return routing


def status() -> dict[str, Any]:
    """Diagnostics view — booleans/enums/counts ONLY (no content). Mirrors the
    local_text ledger pattern."""
    try:
        from app.config import (
            privacy_cloud_fallback_policy,
            privacy_default_level,
            privacy_routing_enabled,
            privacy_secrets_never_cloud,
            vance_mode,
        )
        enabled = privacy_routing_enabled()
        default_level = privacy_default_level()
        policy = privacy_cloud_fallback_policy()
        secrets_never = privacy_secrets_never_cloud()
        active_mode = vance_mode()
    except Exception:  # noqa: BLE001 — diagnostics must never crash
        enabled, default_level, policy = False, "normal", "block"
        secrets_never, active_mode = True, "simple"

    # Per-mode defaults (computed without mutating env — best effort).
    per_mode = _per_mode_defaults()

    with _LOCK:
        recent = list(_RECENT)
    counts = {
        "classified": len(recent),
        "blocked": sum(1 for r in recent if r.get("blocked")),
        "routed_local": sum(1 for r in recent if r.get("provider_selected") == "ollama"),
        "cloud_fallback_approved": sum(1 for r in recent
                                       if r.get("cloud_fallback_approved")),
    }
    return {
        "enabled": bool(enabled),
        "active_mode": active_mode,
        "default_level": default_level,
        "per_mode_defaults": per_mode,
        "local_provider_available": capable_local_available(),
        "cloud_fallback_policy": policy,
        "highly_sensitive_local_only": True,
        "recent": counts,
        "secrets_never_to_cloud": bool(secrets_never),
        "secrets_exposed": False,
    }


def _per_mode_defaults() -> dict[str, str]:
    """Privacy default level per mode (content-free). simple is most cautious."""
    import os

    from app.config import VANCE_MODES, PRIVACY_LEVELS
    raw = os.environ.get("VANCE_PRIVACY_DEFAULT_LEVEL", "").strip().lower()
    out: dict[str, str] = {}
    for m in VANCE_MODES:
        if raw in PRIVACY_LEVELS:
            out[m] = raw
        else:
            out[m] = "private" if m == "simple" else "normal"
    return out


def readiness_item() -> dict[str, Any]:
    """Readiness `_item` for the intelligence category (ready/warn/blocked)."""
    from app.services.readiness import _item
    try:
        from app.config import privacy_routing_enabled
        enabled = privacy_routing_enabled()
    except Exception:  # noqa: BLE001
        enabled = False

    if not enabled:
        return _item("privacy_routing", "Local privacy routing", "intelligence",
                     "warn", "off (no privacy-aware routing)",
                     "Set VANCE_PRIVACY_ROUTING_ENABLED=1 to keep private work local.")
    if capable_local_available():
        return _item("privacy_routing", "Local privacy routing", "intelligence",
                     "ready", "enabled · capable local model available", "")
    return _item("privacy_routing", "Local privacy routing", "intelligence",
                 "warn",
                 "enabled but no local model — private/highly_sensitive work "
                 "will be blocked/approval-gated until Ollama is up",
                 "Install Ollama + a tools-capable model to keep private work local.")
