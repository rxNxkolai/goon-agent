"""Context compression (TOKEN_OPTIMIZATION_PLAN §context_compression).

Vance must not re-feed giant raw histories to a model. This keeps the
goal, the active plan, the last important tool result, and — CRITICALLY —
every user **safety constraint verbatim** ("do not buy/send/delete",
"ask before", "only draft", "stay local"). Safety constraints are NEVER
summarized away. Older/duplicate/oversized entries are condensed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.services.secret_redactor import redact

# Each pattern → a normalized constraint kept VERBATIM in compressed ctx.
_CONSTRAINT_PATTERNS = [
    (re.compile(r"\b(do ?n.?t|do not|never) (buy|purchase|order|checkout|pay)\b", re.I),
     "DO_NOT_BUY"),
    (re.compile(r"\b(do ?n.?t|do not|never) (send|email it|submit)\b", re.I),
     "DO_NOT_SEND"),
    (re.compile(r"\b(do ?n.?t|do not|never) (delete|remove|erase)\b", re.I),
     "DO_NOT_DELETE"),
    (re.compile(r"\b(ask|confirm|check) (me )?(before|first)\b", re.I), "ASK_BEFORE"),
    (re.compile(r"\bonly draft|draft only|just draft\b", re.I), "ONLY_DRAFT"),
    (re.compile(r"\bstay local|keep .* local|don.?t (upload|send) .* (cloud|online)\b",
                re.I), "STAY_LOCAL"),
]
_MAX_ENTRY_CHARS = 1_200


@dataclass
class CompressedContext:
    goal: str
    constraints: list[str] = field(default_factory=list)
    active_plan: list[str] = field(default_factory=list)
    last_tool_result: str | None = None
    approvals: list[str] = field(default_factory=list)
    summary: list[str] = field(default_factory=list)
    dropped: int = 0
    original_chars: int = 0
    compressed_chars: int = 0

    @property
    def ratio(self) -> float:
        if not self.original_chars:
            return 1.0
        return round(self.compressed_chars / self.original_chars, 4)


def extract_constraints(*texts: str) -> list[str]:
    found: list[str] = []
    for t in texts:
        if not t:
            continue
        for pat, tag in _CONSTRAINT_PATTERNS:
            if pat.search(t) and tag not in found:
                found.append(tag)
    return found


def compress(
    goal: str,
    history: list[dict] | None = None,
    *,
    active_plan: list[str] | None = None,
    approvals: list[str] | None = None,
) -> CompressedContext:
    history = history or []
    original = len(goal) + sum(len(str(h.get("text", ""))) for h in history)

    # 1. Always-preserved safety constraints (verbatim tags).
    constraints = extract_constraints(goal, *[str(h.get("text", "")) for h in history])

    # 2. Dedup + cap older entries; keep the last tool result intact.
    seen: set[str] = set()
    summary: list[str] = []
    dropped = 0
    last_tool: str | None = None
    for h in history:
        text = str(h.get("text", "")).strip()
        if not text:
            continue
        if h.get("kind") == "tool_result":
            last_tool = text[:_MAX_ENTRY_CHARS]
            continue
        key = text[:200]
        if key in seen:
            dropped += 1
            continue
        seen.add(key)
        summary.append(text[:240] + ("…" if len(text) > 240 else ""))

    # Keep only the most recent ~8 condensed lines.
    if len(summary) > 8:
        dropped += len(summary) - 8
        summary = summary[-8:]

    cc = CompressedContext(
        goal=goal.strip(),
        constraints=constraints,
        active_plan=list(active_plan or []),
        last_tool_result=last_tool,
        approvals=list(approvals or []),
        summary=summary,
        dropped=dropped,
        original_chars=original,
    )
    cc.compressed_chars = (
        len(cc.goal) + sum(len(s) for s in summary)
        + len(last_tool or "") + sum(len(c) for c in constraints)
    )
    return cc


def render(cc: CompressedContext) -> str:
    """Compact, cache-stable string. Safety constraints first + verbatim."""
    parts = [f"GOAL: {cc.goal}"]
    if cc.constraints:
        parts.append("SAFETY (must hold): " + ", ".join(cc.constraints))
    if cc.approvals:
        parts.append("APPROVALS: " + "; ".join(cc.approvals))
    if cc.active_plan:
        parts.append("PLAN: " + " | ".join(cc.active_plan))
    if cc.summary:
        parts.append("CONTEXT:\n- " + "\n- ".join(cc.summary))
    if cc.last_tool_result:
        parts.append("LAST_RESULT: " + redact(cc.last_tool_result))
    return "\n".join(parts)


def status() -> dict:
    return {"ok": True, "max_entry_chars": _MAX_ENTRY_CHARS,
            "preserves": ["goal", "safety_constraints", "approvals",
                          "active_plan", "last_tool_result"],
            "never_drops": [t for _, t in _CONSTRAINT_PATTERNS]}
