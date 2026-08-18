"""Per-account monthly budget guard (the pay-as-you-go safety gap).

``budget_guard.py`` enforces only PER-TASK caps. It has no per-account or
monthly aggregate, so a single account can run many tasks in a month with
no ceiling. This module adds that missing dimension.

Design constraints (deliberate, so it can never break existing users):

* DISABLED BY DEFAULT. A cap of ``<= 0`` means "unlimited" and every check
  returns ``allow`` with ``enabled=False``. The guard only does anything
  once an operator configures a positive cap (constructor arg or the
  ``VANCE_ACCOUNT_MONTHLY_CAP_USD`` env var).
* Thresholds: warn at 80 percent of cap, block at 100 percent (projected
  spend including the incoming cost).
* Pure verdict helper (:func:`check_account_month`) for callers that track
  their own monthly totals; a small stateful :class:`AccountBudgetGuard`
  for callers that want this module to do the accumulation.

Nothing here is wired into the live request path by default. See
``WIRE-IN`` note at the bottom for the recommended integration point.
"""
from __future__ import annotations

import os
import threading
import time
from dataclasses import asdict, dataclass

_WARN_AT = 0.80   # warn when projected spend reaches 80% of the monthly cap
_BLOCK_AT = 1.00  # block when projected spend reaches 100% of the monthly cap

_ENV_CAP = "VANCE_ACCOUNT_MONTHLY_CAP_USD"


def default_monthly_cap_usd() -> float:
    """Operator-configured default monthly cap (USD). 0.0 = disabled."""
    raw = os.environ.get(_ENV_CAP, "").strip()
    if not raw:
        return 0.0
    try:
        return float(raw)
    except ValueError:
        return 0.0


def current_month(ts: float | None = None) -> str:
    """UTC year-month key, e.g. ``"2026-06"``."""
    return time.strftime("%Y-%m", time.gmtime(ts if ts is not None else time.time()))


@dataclass
class AccountBudgetVerdict:
    verdict: str           # "allow" | "warn" | "block"
    enabled: bool          # False when no cap is configured (unlimited)
    account_id: str
    month: str
    month_total_usd: float       # spend already recorded this month
    incoming_cost_usd: float     # the cost being checked
    projected_usd: float         # month_total + incoming
    cap_usd: float
    percent_used: float          # projected / cap (0.0 when disabled)
    reason: str

    def to_dict(self) -> dict:
        return asdict(self)


def check_account_month(
    account_id: str,
    *,
    month_total_usd: float,
    incoming_cost_usd: float,
    cap_usd: float,
    month: str | None = None,
) -> AccountBudgetVerdict:
    """Pure verdict: would adding ``incoming_cost_usd`` to this account's
    ``month_total_usd`` breach the monthly ``cap_usd``?

    ``cap_usd <= 0`` → disabled → always ``allow``.
    """
    month = month or current_month()
    projected = round(month_total_usd + incoming_cost_usd, 6)

    if cap_usd <= 0:
        return AccountBudgetVerdict(
            verdict="allow", enabled=False, account_id=account_id, month=month,
            month_total_usd=month_total_usd, incoming_cost_usd=incoming_cost_usd,
            projected_usd=projected, cap_usd=cap_usd, percent_used=0.0,
            reason="monthly cap disabled (unlimited)",
        )

    pct = projected / cap_usd
    if pct >= _BLOCK_AT:
        verdict = "block"
        reason = (f"monthly account budget exceeded: projected "
                  f"${projected:.4f} >= cap ${cap_usd:.4f}")
    elif pct >= _WARN_AT:
        verdict = "warn"
        reason = f"{int(pct * 100)}% of monthly account budget used"
    else:
        verdict = "allow"
        reason = "within monthly account budget"

    return AccountBudgetVerdict(
        verdict=verdict, enabled=True, account_id=account_id, month=month,
        month_total_usd=month_total_usd, incoming_cost_usd=incoming_cost_usd,
        projected_usd=projected, cap_usd=cap_usd, percent_used=round(pct, 4),
        reason=reason,
    )


class AccountBudgetGuard:
    """Stateful per-account, per-month spend ledger with a configurable cap.

    Thread-safe. Disabled by default (cap <= 0). When disabled, it still
    accumulates totals (cheap) but every verdict is ``allow`` so it is a
    pure no-op gate that cannot block real users.
    """

    def __init__(self, cap_usd: float | None = None, *,
                 persist: bool = False) -> None:
        # None = follow the env cap dynamically (so a cap set after import,
        # or by a test monkeypatch, is honored without reconstruction).
        self._cap_override = cap_usd
        # Persistence is OPT-IN (the process singleton only). Ad-hoc guard
        # instances (tests, advisory math) stay pure in-memory so they can
        # never share state through the db.
        self._persist_enabled = bool(persist)
        # key: (account_id, month) -> total_usd
        self._totals: dict[tuple[str, str], float] = {}
        self._lock = threading.RLock()
        self._persisted_loaded = False

    @property
    def cap_usd(self) -> float:
        if self._cap_override is not None:
            return self._cap_override
        return default_monthly_cap_usd()

    # Backwards-compat alias used by older callers/tests.
    @property
    def _cap(self) -> float:
        return self.cap_usd

    @property
    def enabled(self) -> bool:
        return self.cap_usd > 0

    # --- persistence (Blackbox) ------------------------------------------
    # Month totals write through to the task-store SQLite db so the cap
    # survives restarts; a missing db degrades to in-memory only (never
    # raises, never blocks a task on a persistence problem).
    def _load_persisted_locked(self) -> None:
        if self._persisted_loaded or not self._persist_enabled:
            return
        self._persisted_loaded = True
        try:
            from app.services.task_store import TASK_STORE
            conn = TASK_STORE._connection()
            if conn is None:
                return
            with TASK_STORE._lock:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS account_month ("
                    "account_id TEXT NOT NULL, month TEXT NOT NULL, "
                    "total_usd REAL NOT NULL, PRIMARY KEY (account_id, month))")
                cur = conn.execute(
                    "SELECT account_id, month, total_usd FROM account_month")
                for acct, month, total in cur.fetchall():
                    key = (str(acct), str(month))
                    if key not in self._totals:
                        self._totals[key] = float(total)
        except Exception:  # noqa: BLE001 — persistence is best-effort
            pass

    def _persist_locked(self, account_id: str, month: str, total: float) -> None:
        # Write only when persistence is on AND a cap is actually configured;
        # an uncapped guard has nothing to enforce, so it stays out of the db.
        if not (self._persist_enabled and self.enabled):
            return
        try:
            from app.services.task_store import TASK_STORE
            conn = TASK_STORE._connection()
            if conn is None:
                return
            with TASK_STORE._lock:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS account_month ("
                    "account_id TEXT NOT NULL, month TEXT NOT NULL, "
                    "total_usd REAL NOT NULL, PRIMARY KEY (account_id, month))")
                conn.execute(
                    "INSERT INTO account_month (account_id, month, total_usd) "
                    "VALUES (?, ?, ?) ON CONFLICT(account_id, month) "
                    "DO UPDATE SET total_usd = excluded.total_usd",
                    (account_id, month, total))
                conn.commit()
        except Exception:  # noqa: BLE001 — persistence is best-effort
            pass

    def month_total(self, account_id: str, *, month: str | None = None) -> float:
        month = month or current_month()
        with self._lock:
            self._load_persisted_locked()
            return self._totals.get((account_id, month), 0.0)

    def peek(self, account_id: str, *, incoming_cost_usd: float,
             month: str | None = None) -> AccountBudgetVerdict:
        """Read-only verdict for ``incoming_cost_usd`` without recording it."""
        month = month or current_month()
        with self._lock:
            self._load_persisted_locked()
            total = self._totals.get((account_id, month), 0.0)
        return check_account_month(
            account_id, month_total_usd=total,
            incoming_cost_usd=incoming_cost_usd, cap_usd=self.cap_usd, month=month,
        )

    def add_and_check(self, account_id: str, *, incoming_cost_usd: float,
                      month: str | None = None) -> AccountBudgetVerdict:
        """Record ``incoming_cost_usd`` against the account's month then return
        the resulting verdict (projection includes the just-added cost)."""
        month = month or current_month()
        with self._lock:
            self._load_persisted_locked()
            prior = self._totals.get((account_id, month), 0.0)
            new_total = round(prior + incoming_cost_usd, 6)
            self._totals[(account_id, month)] = new_total
            self._persist_locked(account_id, month, new_total)
        # Verdict is computed on prior + incoming so projected == new_total.
        return check_account_month(
            account_id, month_total_usd=prior,
            incoming_cost_usd=incoming_cost_usd, cap_usd=self.cap_usd, month=month,
        )

    def reset(self, account_id: str | None = None,
              *, month: str | None = None) -> None:
        with self._lock:
            if account_id is None:
                self._totals.clear()
                return
            month = month or current_month()
            self._totals.pop((account_id, month), None)

    def status(self) -> dict:
        with self._lock:
            return {
                "ok": True,
                "enabled": self.enabled,
                "cap_usd": self._cap,
                "tracked_account_months": len(self._totals),
                "warn_at_pct": int(_WARN_AT * 100),
                "block_at_pct": int(_BLOCK_AT * 100),
            }


# Process-global guard. Disabled unless VANCE_ACCOUNT_MONTHLY_CAP_USD is set.
# The singleton persists month totals (Blackbox) so a configured cap survives
# restarts; ad-hoc instances never touch the db.
ACCOUNT_BUDGET_GUARD = AccountBudgetGuard(persist=True)


# ---------------------------------------------------------------------------
# WIRE-IN (not enabled by default; documented for a future live wave)
# ---------------------------------------------------------------------------
# The clean integration seam is ghost-core/agent/openclaw_route.py, right
# after dispatch() succeeds and per-task cost is already known:
#
#     # account_email is already a parameter of try_openclaw_route()
#     cost = getattr(getattr(outcome, "cost_summary", None), "estimated_usd", 0.0)
#     verdict = ACCOUNT_BUDGET_GUARD.add_and_check(
#         account_email or "anonymous", incoming_cost_usd=cost)
#     if verdict.verdict == "block":
#         # surface as cost_capped, mirroring BudgetGuard breaches; do NOT
#         # raise; the run already completed, this gates the NEXT one.
#         ...
#
# Because the guard is disabled (cap <= 0) until an operator sets
# VANCE_ACCOUNT_MONTHLY_CAP_USD, wiring it in is safe: it is a pure no-op
# for every existing user until a cap is configured.
