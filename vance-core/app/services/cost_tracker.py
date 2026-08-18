"""Cost / token tracking (TOKEN_OPTIMIZATION_PLAN §cost_tracker).

Every model-call-shaped operation records a `UsageRecord`. We do NOT
have a live provider wired this sprint, so token counts are **estimated**
(chars/4 heuristic) and every record is flagged `estimated=True`. We
never claim exact provider billing. T0 (deterministic, no LLM) records
0 tokens / $0, truthful, not faked.

Pricing is a provider-neutral nominal table (USD per 1M tokens) used
only to surface an *estimated* cost so budgets and the cost UI work.
"""

from __future__ import annotations

import threading
import time
from dataclasses import asdict, dataclass, field
from typing import Any

# Nominal provider-neutral prices (USD / 1M tokens). Estimation only.
# These are intentionally conservative (high) tier buckets used ONLY when we
# do NOT know the real model name. They over-estimate vs. real model pricing
# (T1 input is ~5.3x and output ~6.7x gpt-4o-mini) by design: a tier bucket
# must cover the worst model in its class. Prefer the named-model table below
# whenever a concrete model name is known.
_TIER_PRICE = {
    "T0": (0.0, 0.0),       # deterministic, no LLM
    "T1": (0.80, 4.00),     # cheap class (in, out)
    "T2": (4.00, 20.00),    # strong class (in, out)
}

# Authoritative named-model prices (USD / 1M tokens), mirrored from
# ghost-core/runtime/telemetry.py:_PRICING. vance-core cannot import that
# module (separate package root) so the table is duplicated here as a single
# source for this package. Keep the two in sync if telemetry.py changes.
# Tuple is (input_per_1m, output_per_1m).
_MODEL_PRICE: dict[str, tuple[float, float]] = {
    "claude-opus-4":     (15.00, 75.00),
    "claude-opus-4-1":   (15.00, 75.00),
    "claude-sonnet-4-6": (3.00, 15.00),
    "claude-sonnet-4":   (3.00, 15.00),
    "claude-haiku-4-5":  (1.00, 5.00),
    "claude-haiku-4":    (0.80, 4.00),
    "gpt-4o":            (2.50, 10.00),
    "gpt-4o-mini":       (0.15, 0.60),
    "gpt-4-turbo":       (10.00, 30.00),
    "gpt-3.5-turbo":     (0.50, 1.50),
    "o1":                (15.00, 60.00),
    "o1-mini":           (3.00, 12.00),
}


def estimate_tokens(text: str) -> int:
    """Rough, deterministic token estimate (~4 chars/token)."""
    if not text:
        return 0
    return max(1, (len(text) + 3) // 4)


def estimate_cost_usd(tier: str, in_tokens: int, out_tokens: int) -> float:
    pin, pout = _TIER_PRICE.get(tier, _TIER_PRICE["T1"])
    return round((in_tokens / 1_000_000) * pin + (out_tokens / 1_000_000) * pout, 6)


def _match_model(model: str | None) -> str | None:
    """Resolve a model string to a key in _MODEL_PRICE (exact, then prefix)."""
    m = (model or "").lower()
    if not m:
        return None
    if m in _MODEL_PRICE:
        return m
    for key in _MODEL_PRICE:
        if m.startswith(key):
            return key
    return None


def estimate_usd_for_model(
    model: str | None, in_tokens: int, out_tokens: int
) -> float | None:
    """USD cost from the authoritative named-model table.

    Returns None for unknown / empty model names so the caller can choose how
    to fall back, rather than silently billing $0 (which would mask spend).
    """
    key = _match_model(model)
    if key is None:
        return None
    pin, pout = _MODEL_PRICE[key]
    return round((in_tokens / 1_000_000) * pin + (out_tokens / 1_000_000) * pout, 6)


def record_usage_cost(
    *, tier: str, model: str | None, in_tokens: int, out_tokens: int
) -> float:
    """Resolve the USD cost for a usage record, preferring REAL counts priced
    from the named-model table. Falls back to the (over-estimating) tier table
    only when the model is unknown, so existing tier-only behaviour is intact.
    """
    real = estimate_usd_for_model(model, in_tokens, out_tokens)
    if real is not None:
        return real
    return estimate_cost_usd(tier, in_tokens, out_tokens)


@dataclass
class UsageRecord:
    task_id: str
    agent_id: str
    model_tier: str
    model_name: str | None
    reason: str
    input_tokens_estimated: int
    output_tokens_estimated: int
    total_tokens_estimated: int
    estimated_cost_usd: float
    timestamp: float = field(default_factory=time.time)
    estimated: bool = True  # never "exact provider billing"


class CostTracker:
    def __init__(self) -> None:
        self._rows: list[UsageRecord] = []
        self._lock = threading.RLock()

    def record(self, *, task_id: str, agent_id: str, tier: str,
               reason: str, in_tokens: int, out_tokens: int,
               model_name: str | None = None) -> UsageRecord:
        rec = UsageRecord(
            task_id=task_id, agent_id=agent_id, model_tier=tier,
            model_name=model_name, reason=reason,
            input_tokens_estimated=in_tokens,
            output_tokens_estimated=out_tokens,
            total_tokens_estimated=in_tokens + out_tokens,
            estimated_cost_usd=estimate_cost_usd(tier, in_tokens, out_tokens),
        )
        with self._lock:
            self._rows.append(rec)
        return rec

    def record_usage(self, *, task_id: str, agent_id: str, tier: str,
                     reason: str, in_tokens: int, out_tokens: int,
                     model_name: str | None = None) -> UsageRecord:
        """Record usage from REAL token counts, priced from the named-model
        table when ``model_name`` is known (falls back to the tier table
        otherwise). Same row shape as :meth:`record`; ``estimated`` stays True
        because token counts may be observed/heuristic and we never claim
        exact provider billing.
        """
        cost = record_usage_cost(tier=tier, model=model_name,
                                 in_tokens=in_tokens, out_tokens=out_tokens)
        rec = UsageRecord(
            task_id=task_id, agent_id=agent_id, model_tier=tier,
            model_name=model_name, reason=reason,
            input_tokens_estimated=in_tokens,
            output_tokens_estimated=out_tokens,
            total_tokens_estimated=in_tokens + out_tokens,
            estimated_cost_usd=cost,
        )
        with self._lock:
            self._rows.append(rec)
        return rec

    # --- aggregation -------------------------------------------------------
    def for_task(self, task_id: str) -> dict[str, Any]:
        with self._lock:
            rows = [r for r in self._rows if r.task_id == task_id]
        return self._agg(rows)

    def session(self) -> dict[str, Any]:
        with self._lock:
            rows = list(self._rows)
        return self._agg(rows)

    def telemetry_summary(self, since_seconds: int = 86400) -> dict[str, Any]:
        """Exact VANCE_CORE_API_CONTRACT telemetry shape (estimated values)."""
        cutoff = time.time() - since_seconds
        with self._lock:
            rows = [r for r in self._rows if r.timestamp >= cutoff]
        by_tier: dict[str, dict] = {}
        for r in rows:
            b = by_tier.setdefault(r.model_tier, {"key": r.model_tier, "calls": 0,
                                                  "tokens_in": 0, "tokens_out": 0,
                                                  "cost_usd": 0.0, "cached_in": 0})
            b["calls"] += 1
            b["tokens_in"] += r.input_tokens_estimated
            b["tokens_out"] += r.output_tokens_estimated
            b["cost_usd"] = round(b["cost_usd"] + r.estimated_cost_usd, 6)
        top = sorted(
            ({"task_id": r.task_id, "cost_usd": r.estimated_cost_usd,
              "subsystem": r.reason, "started_at": r.timestamp} for r in rows),
            key=lambda x: x["cost_usd"], reverse=True)[:5]
        return {
            "since_seconds": since_seconds,
            "total_calls": len(rows),
            "total_cost_usd": round(sum(r.estimated_cost_usd for r in rows), 6),
            "total_tokens_in": sum(r.input_tokens_estimated for r in rows),
            "total_tokens_out": sum(r.output_tokens_estimated for r in rows),
            "total_cached_in": 0,
            "cache_hit_ratio": 0.0,
            "breakdown": list(by_tier.values()),
            "top_expensive": top,
            "estimated": True,  # additive marker, never "exact billing"
        }

    @staticmethod
    def _agg(rows: list[UsageRecord]) -> dict[str, Any]:
        return {
            "calls": len(rows),
            "total_tokens_estimated": sum(r.total_tokens_estimated for r in rows),
            "estimated_cost_usd": round(sum(r.estimated_cost_usd for r in rows), 6),
            "estimated": True,
            "by_tier": _count_by(rows, "model_tier"),
            "by_agent": _count_by(rows, "agent_id"),
        }

    def status(self) -> dict[str, Any]:
        s = self.session()
        return {"ok": True, "durable": False, "estimated": True,
                "calls": s["calls"],
                "total_tokens_estimated": s["total_tokens_estimated"],
                "estimated_cost_usd": s["estimated_cost_usd"]}


def _count_by(rows: list[UsageRecord], attr: str) -> dict[str, int]:
    out: dict[str, int] = {}
    for r in rows:
        k = getattr(r, attr)
        out[k] = out.get(k, 0) + 1
    return out


COST_TRACKER = CostTracker()
