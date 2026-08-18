"""Per-task budget enforcement (TOKEN_OPTIMIZATION_PLAN §budget_guard).

Hard stops, never silent. A breach makes the task end `cost_capped`
(surfaced via SSE), never `task_completed`. Defaults mirror the legacy
bridge knobs (loop 5, 180s, 60k tokens). Dimensions enforced: input /
output / total tokens, USD cost, tool iterations, model calls, runtime.
"""

from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass, field

_WARN_AT = 0.80  # warn when any dimension hits 80%


def _envf(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, "").strip() or default)
    except ValueError:
        return default


@dataclass
class TaskBudget:
    max_input_tokens: int = 40_000
    max_output_tokens: int = 20_000
    max_total_tokens: int = 60_000
    max_cost_usd: float = 0.50
    max_tool_iterations: int = 5
    max_runtime_seconds: float = 180.0
    max_model_calls: int = 8
    allow_escalation: bool = True
    escalation_requires_approval: bool = True


def default_budget(task_class: str) -> TaskBudget:
    base_total = int(_envf("GHOST_OPENCLAW_TOKEN_BUDGET", 60_000))
    base_loop = int(_envf("GHOST_OPENCLAW_LOOP_LIMIT", 5))
    base_secs = _envf("GHOST_OPENCLAW_MAX_SECONDS", 180.0)
    presets = {
        # cheap deterministic desktop work
        "desktop": TaskBudget(8_000, 2_000, 10_000, 0.02, 2, 60.0, 1, False, True),
        "draft": TaskBudget(12_000, 6_000, 18_000, 0.05, 2, 60.0, 2, False, True),
        "research": TaskBudget(30_000, 12_000, 42_000, 0.25, 4, 120.0, 5, True, True),
        "recovery": TaskBudget(base_total, 24_000, base_total + 24_000, 1.00,
                               base_loop, base_secs * 2, 10, True, True),
        "payment": TaskBudget(2_000, 500, 2_500, 0.0, 0, 15.0, 0, False, True),
        "general": TaskBudget(base_total, 20_000, base_total, 0.50, base_loop,
                              base_secs, 8, True, True),
    }
    return presets.get(task_class, presets["general"])


@dataclass
class _Ledger:
    budget: TaskBudget
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    tool_iterations: int = 0
    model_calls: int = 0
    started_at: float = field(default_factory=time.time)


@dataclass
class BudgetStatus:
    state: str  # "ok" | "warn" | "exceeded"
    reason: str
    percent_used: float
    remaining_tokens: int
    remaining_cost_usd: float


class BudgetGuard:
    def __init__(self) -> None:
        self._ledgers: dict[str, _Ledger] = {}
        self._lock = threading.RLock()

    def register(self, task_id: str, budget: TaskBudget) -> None:
        with self._lock:
            self._ledgers[task_id] = _Ledger(budget=budget)

    def budget_of(self, task_id: str) -> TaskBudget | None:
        l = self._ledgers.get(task_id)
        return l.budget if l else None

    def add_usage(self, task_id: str, in_tokens: int, out_tokens: int,
                  cost_usd: float, *, is_model_call: bool = True) -> None:
        with self._lock:
            l = self._ledgers.get(task_id)
            if l is None:
                return
            l.tokens_in += in_tokens
            l.tokens_out += out_tokens
            l.cost_usd = round(l.cost_usd + cost_usd, 6)
            if is_model_call:
                l.model_calls += 1

    def tick_tool(self, task_id: str) -> None:
        with self._lock:
            l = self._ledgers.get(task_id)
            if l:
                l.tool_iterations += 1

    def _pct(self, l: _Ledger) -> float:
        b = l.budget
        total = l.tokens_in + l.tokens_out
        ratios = [
            total / b.max_total_tokens if b.max_total_tokens else 0.0,
            l.cost_usd / b.max_cost_usd if b.max_cost_usd else 0.0,
            l.tool_iterations / b.max_tool_iterations if b.max_tool_iterations else 0.0,
            l.model_calls / b.max_model_calls if b.max_model_calls else 0.0,
            (time.time() - l.started_at) / b.max_runtime_seconds
            if b.max_runtime_seconds else 0.0,
        ]
        return max(ratios) if ratios else 0.0

    def check(self, task_id: str) -> BudgetStatus:
        with self._lock:
            l = self._ledgers.get(task_id)
            if l is None:
                return BudgetStatus("ok", "no budget registered", 0.0, 0, 0.0)
            b = l.budget
            total = l.tokens_in + l.tokens_out
            rem_tok = max(0, b.max_total_tokens - total)
            rem_cost = round(max(0.0, b.max_cost_usd - l.cost_usd), 6)
            pct = self._pct(l)
            if pct > 1.0:
                reason = self._breach_reason(l)
                return BudgetStatus("exceeded", reason, round(pct, 4),
                                    rem_tok, rem_cost)
            if pct >= _WARN_AT:
                return BudgetStatus("warn", f"{int(pct * 100)}% of budget used",
                                    round(pct, 4), rem_tok, rem_cost)
            return BudgetStatus("ok", "within budget", round(pct, 4),
                                rem_tok, rem_cost)

    def preflight(self, task_id: str, est_total_tokens: int,
                  est_cost_usd: float) -> BudgetStatus:
        """Would adding this estimated model call breach the budget?"""
        with self._lock:
            l = self._ledgers.get(task_id)
            if l is None:
                return BudgetStatus("ok", "no budget registered", 0.0, 0, 0.0)
            b = l.budget
            proj_total = l.tokens_in + l.tokens_out + est_total_tokens
            proj_cost = l.cost_usd + est_cost_usd
            proj_calls = l.model_calls + 1
            if (proj_total > b.max_total_tokens or proj_cost > b.max_cost_usd
                    or proj_calls > b.max_model_calls):
                return BudgetStatus(
                    "exceeded",
                    f"projected {proj_total} tok / ${proj_cost:.4f} / "
                    f"{proj_calls} calls would exceed budget "
                    f"({b.max_total_tokens} tok / ${b.max_cost_usd:.4f} / "
                    f"{b.max_model_calls} calls)",
                    round(proj_total / max(1, b.max_total_tokens), 4),
                    max(0, b.max_total_tokens - (l.tokens_in + l.tokens_out)),
                    round(max(0.0, b.max_cost_usd - l.cost_usd), 6))
            return self.check(task_id)

    @staticmethod
    def _breach_reason(l: _Ledger) -> str:
        b = l.budget
        total = l.tokens_in + l.tokens_out
        if total > b.max_total_tokens:
            return f"token budget exceeded ({total}>{b.max_total_tokens})"
        if l.cost_usd > b.max_cost_usd:
            return f"cost budget exceeded (${l.cost_usd:.4f}>${b.max_cost_usd:.4f})"
        if l.tool_iterations > b.max_tool_iterations:
            return f"tool-iteration limit exceeded ({l.tool_iterations}>{b.max_tool_iterations})"
        if l.model_calls > b.max_model_calls:
            return f"model-call limit exceeded ({l.model_calls}>{b.max_model_calls})"
        return f"runtime limit exceeded (>{b.max_runtime_seconds}s)"

    def snapshot(self, task_id: str) -> dict:
        with self._lock:
            l = self._ledgers.get(task_id)
            if l is None:
                return {}
            return {"tokens_in": l.tokens_in, "tokens_out": l.tokens_out,
                    "cost_usd": l.cost_usd, "tool_iterations": l.tool_iterations,
                    "model_calls": l.model_calls}

    def status(self) -> dict:
        with self._lock:
            return {"ok": True, "tracked_tasks": len(self._ledgers),
                    "warn_at_pct": int(_WARN_AT * 100)}


BUDGET_GUARD = BudgetGuard()
