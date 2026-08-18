"""Reflection Worker (Hermes background-review pattern, Vance-native).

After a task completes, if `VANCE_REFLECTION_ENABLED` is set, run ONE cheap
auxiliary reflection pass to PROPOSE durable memory candidates — staged into the
existing approval-gated memory inbox (never auto-approved, never injected). It
is provider-aware (routes via the Vance provider abstraction): when a local
Ollama model is available it does a real local extraction; otherwise it falls
back to a conservative, deterministic heuristic over the user's OWN words (no
fabrication). It NEVER blocks the task and NEVER raises into the user flow.

Safety: candidates only land in the inbox (pending). Even a model-proposed
candidate is harmless — the user approves/rejects. Zero main-context cost: this
runs out-of-band after the task is already terminal.
"""

from __future__ import annotations

import re
from typing import Any

# Conservative durable-preference signals — match the USER'S OWN words only.
_PATTERNS = [
    re.compile(r"\bi (?:prefer|like|love|usually|always|tend to)\b[^.!?\n]{2,80}", re.I),
    re.compile(r"\bi (?:don'?t|do not) (?:like|want)\b[^.!?\n]{2,80}", re.I),
    re.compile(r"\bmy (?:name|email|timezone|time zone|budget|company|role|"
               r"favorite \w+|preferred \w+) is\b[^.!?\n]{2,80}", re.I),
    re.compile(r"\bi(?:'m| am) (?:based in|located in|from)\b[^.!?\n]{2,60}", re.I),
    re.compile(r"\bcall me\b[^.!?\n]{2,40}", re.I),
]
_MAX_CANDIDATES = 3


def enabled() -> bool:
    from app.config import _truthy
    return _truthy("VANCE_REFLECTION_ENABLED")


def _heuristic_candidates(text: str) -> list[str]:
    """Extract durable-preference candidates from the user's own words. Returns
    [] when nothing clearly memorable is present — never fabricates."""
    out: list[str] = []
    seen: set[str] = set()
    for pat in _PATTERNS:
        for m in pat.finditer(text or ""):
            cand = " ".join(m.group(0).split()).strip().rstrip(".,;")
            key = cand.lower()
            if cand and key not in seen and len(cand) >= 6:
                seen.add(key)
                out.append(cand[0].upper() + cand[1:])
            if len(out) >= _MAX_CANDIDATES:
                return out
    return out


def _local_model_candidates(text: str) -> list[str] | None:
    """Real local extraction via Ollama — ONLY when the adapter is available.
    Returns parsed candidates, or None if local routing is unavailable (caller
    falls back to the heuristic). Never raises."""
    try:
        from app.services.providers.ollama_provider import OLLAMA_PROVIDER, enabled as oll_on
        from app.services.providers.ollama_provider import reachable, usable_models
        if not (oll_on() and reachable() and usable_models()):
            return None
        prompt = (
            "From the text below, list 0-3 DURABLE facts or preferences about "
            "the user that are worth remembering long-term, one per line, no "
            "numbering. If there is nothing durable, reply exactly NONE.\n\n"
            + (text or "")[:2000])
        res = OLLAMA_PROVIDER.complete({"tier": "T1", "prompt": prompt})
        if not res.get("ok"):
            return None
        lines = [ln.strip("-* \t") for ln in str(res.get("text", "")).splitlines()]
        cands = [ln for ln in lines if ln and ln.upper() != "NONE"][:_MAX_CANDIDATES]
        return cands
    except Exception:  # noqa: BLE001
        return None


def reflect_on_task(task_id: str) -> dict[str, Any]:
    """Propose memory candidates from a completed task → inbox (approval-gated).
    Flag-off → no-op. Never raises, never blocks, never auto-approves."""
    if not enabled():
        return {"enabled": False, "proposed": 0}
    try:
        from app.services.memory_inbox import MEMORY_INBOX
        from app.services.task_store import TASK_STORE
        task = TASK_STORE.get(task_id)
        if task is None:
            return {"enabled": True, "proposed": 0, "reason": "task_not_found"}
        # Don't reflect on blocked/failed payment tasks — nothing to learn.
        if (task.status_reason or "") in ("payment_blocked",):
            return {"enabled": True, "proposed": 0, "reason": "skipped_payment"}
        text = " ".join(filter(None, [task.user_prompt or "",
                                      task.result_summary or ""]))
        mode = "local_model"
        cands = _local_model_candidates(text)
        if cands is None:
            mode = "heuristic"
            cands = _heuristic_candidates(text)
        # Provider-awareness (transparency): record which provider WOULD handle a
        # richer reflection. No model call here unless local was available above.
        provider = "ollama" if mode == "local_model" else "heuristic"
        staged: list[str] = []
        for c in cands:
            item = MEMORY_INBOX.stage_from_task(
                task_id=task_id, content=c, kind="reflection",
                metadata={"origin": "reflection", "reflection_mode": mode})
            staged.append(item.id)
        return {"enabled": True, "proposed": len(staged), "mode": mode,
                "provider": provider, "candidate_ids": staged}
    except Exception as exc:  # noqa: BLE001 — reflection must never break a task
        return {"enabled": True, "proposed": 0, "error": type(exc).__name__}


def status() -> dict[str, Any]:
    """Diagnostics — secret-free."""
    return {
        "enabled": enabled(),
        "mode": "background (after task completion)",
        "extractor": "local_model when Ollama available, else conservative heuristic",
        "auto_approve": False,
        "injects_prompt": False,
        "max_candidates_per_task": _MAX_CANDIDATES,
        "note": "proposes approval-gated memory candidates only; zero main-context cost",
    }
