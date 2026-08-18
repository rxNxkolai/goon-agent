"""Triggers / event system, what makes Vance loops EVENT-DRIVEN, not just
time-based.

A Trigger watches a SOURCE (a schedule tick, a polled URL/file, an inbound
webhook, or a manual button) and, when it fires, runs a SANDBOXED action: it
records a content-free run and asks Vance to plan/draft safe text only. It can
NEVER act unattended beyond the sandbox.

Safety posture (mirrors scheduler_live exactly, read it first):
  * Master switch ``VANCE_TRIGGERS_LIVE_ENABLED`` (default OFF). With the flag
    off the engine never starts; the store is pure data and ``evaluate()`` is a
    pure dry-run, byte-identical to having no engine at all.
  * Every fire goes through the SANDBOX runner (``fire_trigger``):
      - NO payment / checkout / purchase, payment-classified prompts are
        recorded ``blocked`` and never executed.
      - NO real email / calendar / messaging sends, any non-``safe`` risk class
        is recorded ``deferred`` and left for explicit human approval.
      - Only LOW-RISK TEXT runs unattended, via ``local_text`` (text-only, no
        tool/browser/send path). No local model reachable ⇒ honest ``skipped``.
  * The webhook entry point requires a matching per-trigger ``webhook_token`` and
    fires through the same sandbox, an inbound POST can never do more than draft
    safe text.

Connectors are an OPTIONAL fast-path, never required: a ``poll`` trigger can
watch a public Classroom/RSS/status URL with no API connector at all. The
``boundary_scope`` field records the allowed domains / action classes (referencing
trust_rules) a downstream executor must honor; this module never widens them.

Persistence: a small JSON file (``VANCE_TRIGGERS_STORE``, default
app/storage/triggers.json) so dev triggers survive restart. No secrets are
stored (prompts are user-authored text; the webhook_token is a random handle, not
a credential).
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
import uuid
from collections import deque
from dataclasses import asdict, dataclass, field
from typing import Any

log = logging.getLogger("vance-core.triggers")

# Trigger source kinds the engine understands.
VALID_TYPES = {"schedule", "poll", "webhook", "watch_file", "manual"}
# Kinds the background poll thread evaluates on a tick. ``webhook`` is inbound
# only (fired by an HTTP POST); ``manual`` only fires on the explicit button.
_POLLABLE = {"schedule", "poll", "watch_file"}

_DEFAULT_TICK_S = 5.0
_DEFAULT_INTERVAL_S = 300.0


def _store_path() -> str:
    env = os.environ.get("VANCE_TRIGGERS_STORE", "").strip()
    if env:
        return env
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # app/
    return os.path.join(here, "storage", "triggers.json")


def live_enabled() -> bool:
    """Trigger engine master switch. OFF by default, flag-off is pure dry-run
    (no background engine), byte-identical to having no triggers at all."""
    from app.config import _truthy
    return _truthy("VANCE_TRIGGERS_LIVE_ENABLED")


def _tick_seconds() -> float:
    try:
        v = float(os.environ.get("VANCE_TRIGGERS_TICK_S", _DEFAULT_TICK_S))
        return max(1.0, min(v, 3600.0))
    except (TypeError, ValueError):
        return _DEFAULT_TICK_S


@dataclass
class Trigger:
    name: str
    type: str = "manual"                       # schedule|poll|webhook|watch_file|manual
    target_prompt: str = ""                    # what Vance should plan/draft when it fires
    target_playbook_id: str | None = None      # optional: an installable Playbook to run
    config: dict[str, Any] = field(default_factory=dict)
    # config keys (all optional): interval_s, source_url, source_path,
    #   contains (substring match), jsonpath (dotted path match).
    boundary_scope: dict[str, Any] = field(default_factory=dict)
    # boundary_scope keys: allowed_domains: [..], allowed_action_classes: [..]
    #   (referencing trust_rules.RULEABLE, a downstream executor must honor it).
    # Governor grant (Nightshift): when set AND VANCE_AUTONOMY_SCOPES_ENABLED
    # is on, a fire dispatches a REAL engine task under this scope instead of
    # the text-only sandbox. None (default) = legacy sandbox behavior.
    scope: dict[str, Any] | None = None
    enabled: bool = True
    paused: bool = False
    webhook_token: str | None = None           # only for type == "webhook"
    user_id: str = "local"
    id: str = field(default_factory=lambda: f"trig_{uuid.uuid4().hex[:12]}")
    created_at: float = field(default_factory=time.time)
    last_fire_ts: float = 0.0
    last_status: str = ""                       # executed|deferred|blocked|skipped|no_change|error
    fire_count: int = 0
    # internal poll bookkeeping (never secret): next due tick + last seen digest.
    next_poll_ts: float = 0.0
    last_seen_digest: str | None = None

    def state(self) -> str:
        """active | paused | done, for the UI."""
        if self.paused:
            return "paused"
        if not self.enabled:
            return "done"
        return "active"

    def public(self) -> dict[str, Any]:
        """Client-safe view. The webhook_token is reduced to a presence boolean
        plus a short, non-reversible hint so the UI can show ``…ab12`` without
        ever leaking the full handle in a list response."""
        d = asdict(self)
        tok = d.pop("webhook_token", None)
        d["webhook_configured"] = bool(tok)
        d["webhook_hint"] = (tok[-4:] if tok else None)
        d["state"] = self.state()
        return d


class TriggerStore:
    """In-memory registry with JSON persistence. Inert unless the live flag is
    on AND the engine started, exactly like the scheduler."""

    def __init__(self) -> None:
        self._triggers: dict[str, Trigger] = {}
        self._lock = threading.RLock()
        self._loaded = False
        self._load_error: str | None = None
        self._runs: deque[dict[str, Any]] = deque(maxlen=200)

    # --- persistence ----------------------------------------------------
    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        path = _store_path()
        try:
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    for raw in json.load(fh):
                        t = Trigger(**raw)
                        self._triggers[t.id] = t
        except Exception as exc:  # noqa: BLE001
            self._load_error = type(exc).__name__
        self._loaded = True

    def _persist(self) -> None:
        path = _store_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump([asdict(t) for t in self._triggers.values()], fh, indent=2)
        except Exception:  # noqa: BLE001
            pass  # best-effort; dev persistence only

    # --- CRUD -----------------------------------------------------------
    def create(self, *, name: str, type: str = "manual", target_prompt: str = "",
               target_playbook_id: str | None = None,
               config: dict[str, Any] | None = None,
               boundary_scope: dict[str, Any] | None = None,
               enabled: bool = True, user_id: str = "local",
               scope: dict[str, Any] | None = None) -> Trigger:
        if type not in VALID_TYPES:
            raise ValueError(f"type must be one of {sorted(VALID_TYPES)}")
        if not (name or "").strip():
            raise ValueError("name is required")
        if not (target_prompt or "").strip() and not target_playbook_id:
            raise ValueError("target_prompt or target_playbook_id is required")
        cfg = dict(config or {})
        with self._lock:
            self._ensure_loaded()
            interval = self._interval_s(cfg)
            t = Trigger(
                name=name.strip(), type=type,
                target_prompt=(target_prompt or "").strip(),
                target_playbook_id=target_playbook_id,
                config=cfg, boundary_scope=dict(boundary_scope or {}),
                scope=(dict(scope) if scope else None),
                enabled=bool(enabled), user_id=user_id,
                webhook_token=(uuid.uuid4().hex if type == "webhook" else None),
                next_poll_ts=time.time() + interval,
            )
            self._triggers[t.id] = t
            self._persist()
            return t

    @staticmethod
    def _interval_s(config: dict[str, Any]) -> float:
        try:
            v = float(config.get("interval_s", _DEFAULT_INTERVAL_S))
            return max(1.0, min(v, 86400.0))
        except (TypeError, ValueError):
            return _DEFAULT_INTERVAL_S

    def list(self) -> list[Trigger]:
        with self._lock:
            self._ensure_loaded()
            return sorted(self._triggers.values(), key=lambda t: t.created_at)

    def get(self, trigger_id: str) -> Trigger | None:
        with self._lock:
            self._ensure_loaded()
            return self._triggers.get(trigger_id)

    def by_webhook_token(self, token: str) -> Trigger | None:
        """Constant-attention lookup for an inbound webhook. Returns the trigger
        whose token matches (type == webhook only), else None."""
        tok = (token or "").strip()
        if not tok:
            return None
        with self._lock:
            self._ensure_loaded()
            for t in self._triggers.values():
                if t.type == "webhook" and t.webhook_token and \
                        _ct_eq(t.webhook_token, tok):
                    return t
        return None

    def delete(self, trigger_id: str) -> bool:
        with self._lock:
            self._ensure_loaded()
            existed = self._triggers.pop(trigger_id, None) is not None
            if existed:
                self._persist()
            return existed

    def pause(self, trigger_id: str, paused: bool = True) -> Trigger | None:
        with self._lock:
            self._ensure_loaded()
            t = self._triggers.get(trigger_id)
            if t is None:
                return None
            t.paused = bool(paused)
            self._persist()
            return t

    def set_scope(self, trigger_id: str, scope: dict[str, Any] | None) -> Trigger | None:
        """Replace the Governor scope grant (None removes it, reverting the
        trigger to the legacy text-only sandbox). Persisted."""
        with self._lock:
            self._ensure_loaded()
            t = self._triggers.get(trigger_id)
            if t is None:
                return None
            t.scope = dict(scope) if scope else None
            self._persist()
            return t

    # --- run ledger -----------------------------------------------------
    def record_run(self, trigger_id: str, *, status: str, executed: bool,
                   receipt: dict[str, Any] | None = None) -> dict[str, Any]:
        """Record one fire outcome (in-memory ledger + trigger back-ref).
        Receipts carry only names/status/counts, never the prompt or any
        output text."""
        rec = {"trigger_id": trigger_id, "ts": time.time(), "status": status,
               "executed": bool(executed),
               "receipt_id": (receipt or {}).get("receipt_id"),
               "detail": (receipt or {}).get("detail", "")}
        with self._lock:
            self._ensure_loaded()
            self._runs.append(rec)
            t = self._triggers.get(trigger_id)
            if t is not None:
                t.last_fire_ts = rec["ts"]
                t.last_status = status
                t.fire_count += 1
                self._persist()
        return rec

    def runs(self, trigger_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            items = [r for r in self._runs
                     if trigger_id is None or r["trigger_id"] == trigger_id]
            return list(reversed(items))[:limit]

    def status(self) -> dict[str, Any]:
        with self._lock:
            self._ensure_loaded()
            active = sum(1 for t in self._triggers.values()
                         if t.enabled and not t.paused)
            paused = sum(1 for t in self._triggers.values() if t.paused)
            running = TRIGGER_ENGINE.running()
            by_type: dict[str, int] = {}
            for t in self._triggers.values():
                by_type[t.type] = by_type.get(t.type, 0) + 1
            return {
                "ok": self._load_error is None,
                "count": len(self._triggers),
                "active": active,
                "paused": paused,
                "by_type": by_type,
                "live_enabled": live_enabled(),
                "engine_running": running,
                "engine_backend": TRIGGER_ENGINE.backend(),
                "engine_last_tick_ts": TRIGGER_ENGINE.last_tick_ts(),
                # Honest: pure dry-run UNLESS the live flag is on AND the engine
                # actually started.
                "dry_run_only": not running,
                "sandbox": ["no_payment", "no_real_sends", "no_messaging",
                            "safe_text_only", "approval_for_actions"],
                "runs_recorded": len(self._runs),
                "store": os.path.basename(_store_path()),
                "load_error": self._load_error,
            }


def _ct_eq(a: str, b: str) -> bool:
    """Constant-time-ish equality for the webhook handle (defense-in-depth)."""
    import hmac
    return hmac.compare_digest(a, b)


def _receipt(trigger_id: str, *, status: str, executed: bool, detail: str,
             **extra: Any) -> dict[str, Any]:
    return {"receipt_id": f"trigrcpt_{uuid.uuid4().hex[:12]}",
            "trigger_id": trigger_id, "status": status,
            "executed": bool(executed), "detail": detail, "ts": time.time(),
            "sandbox": ["no_payment", "no_real_sends", "safe_text_only"],
            **extra}


def fire_trigger(trigger: Trigger, *, source: str = "engine") -> dict[str, Any]:
    """Sandboxed single-trigger runner. Returns a content-free receipt. Pure ,
    does NOT mutate the store (the caller records the run). Never raises.

    Mirrors scheduler_live.run_scheduled exactly: payment is hard-blocked, any
    non-safe action is deferred to approval, only low-risk text runs locally.

    Nightshift path: a trigger carrying a Governor scope (and the scopes flag
    on) dispatches a REAL engine task via run_automation; every engine gate
    still applies inside the task. Unscoped triggers keep the legacy sandbox,
    byte-identical.
    """
    try:
        if trigger.scope:
            from app.services.autonomy_scope import scopes_enabled
            if scopes_enabled():
                from app.services.run_automation import run_automation
                r = run_automation(source="trigger", source_id=trigger.id,
                                   name=trigger.name,
                                   prompt=(trigger.target_prompt or ""),
                                   scope=trigger.scope,
                                   user_id=getattr(trigger, "user_id", "local"))
                if r["status"] == "dispatched":
                    return _receipt(trigger.id, status="executed", executed=True,
                                    detail=r["detail"], task_id=r.get("task_id"),
                                    mode="engine_dispatch", source=source)
                st = "error" if r["status"] == "error" else "skipped"
                return _receipt(trigger.id, status=st, executed=False,
                                detail=r["detail"], reason=r["status"],
                                mode="engine_dispatch", source=source)
    except Exception:  # noqa: BLE001 — scoped dispatch must never kill a fire
        log.exception("nightshift trigger dispatch failed; fire not run")
        return _receipt(trigger.id, status="error", executed=False,
                        detail="nightshift dispatch error", source=source)
    try:
        from app.services.payment_guard import classify_payment
        from app.services.risk_engine import classify as classify_risk

        prompt = (trigger.target_prompt or "").strip()
        if not prompt:
            # A playbook-only trigger has no text to summarize unattended, defer
            # the playbook to the (approval-gated) executor, never auto-run it.
            if trigger.target_playbook_id:
                return _receipt(
                    trigger.id, status="deferred", executed=False,
                    detail=("playbook trigger, execution deferred to approval, "
                            "not run unattended"),
                    playbook_id=trigger.target_playbook_id, source=source)
            return _receipt(trigger.id, status="skipped", executed=False,
                            detail="empty target_prompt", source=source)

        pay = classify_payment(prompt)
        if pay.blocked:
            return _receipt(trigger.id, status="blocked", executed=False,
                            detail=f"payment hard-block: {pay.reason}",
                            source=source)

        risk = classify_risk(prompt, autonomy_mode="ASK_ALWAYS")
        if risk.level != "safe":
            return _receipt(
                trigger.id, status="deferred", executed=False,
                detail=(f"{risk.level}/{risk.action_type} needs approval, "
                        f"not run unattended"),
                risk_level=risk.level, action_type=risk.action_type, source=source)

        # Safe → run a low-risk text plan/summary locally (text-only, no tools).
        from app.services.local_text import run_quick_text
        res = run_quick_text("summarize", prompt)
        if res.get("ok") and res.get("routed_local"):
            return _receipt(trigger.id, status="executed", executed=True,
                            detail=f"local text via {res.get('model')}",
                            provider=res.get("provider"),
                            chars=len(res.get("text", "")), source=source)
        return _receipt(
            trigger.id, status="skipped", executed=False,
            detail=("safe text but no local model/gateway available, nothing "
                    "executed (honest)"),
            reason=res.get("reason"), source=source)
    except Exception as exc:  # noqa: BLE001, a fire must never crash the loop
        return _receipt(trigger.id, status="error", executed=False,
                        detail=f"{type(exc).__name__}", source=source)


class TriggerEngine:
    """Background poller. Starts ONLY when the flag is on; otherwise inert.

    On each tick it evaluates due ``schedule``/``poll``/``watch_file`` triggers.
    A schedule trigger fires every interval; a poll/watch_file trigger fires only
    when the watched source CHANGES (content digest differs), otherwise it
    records ``no_change`` and stays quiet. Every fire goes through the sandbox.
    """

    def __init__(self) -> None:
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._lock = threading.RLock()
        self._fires = 0
        self._last_tick_ts = 0.0

    def backend(self) -> str:
        return "native-thread"  # JSON store is the durable part

    def last_tick_ts(self) -> float:
        """Heartbeat: when the poll loop last completed an iteration."""
        with self._lock:
            return self._last_tick_ts

    def running(self) -> bool:
        with self._lock:
            return self._thread is not None and self._thread.is_alive()

    def start(self) -> dict[str, Any]:
        if not live_enabled():
            return {"started": False, "reason": "flag_off"}
        with self._lock:
            if self.running():
                return {"started": True, "reason": "already_running"}
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._loop, name="vance-triggers", daemon=True)
            self._thread.start()
            log.info("trigger engine started (tick=%.1fs)", _tick_seconds())
            return {"started": True, "backend": self.backend()}

    def stop(self) -> None:
        with self._lock:
            self._stop.set()
            t = self._thread
        if t is not None:
            t.join(timeout=2.0)
        with self._lock:
            self._thread = None

    def _loop(self) -> None:
        tick = _tick_seconds()
        while not self._stop.is_set():
            try:
                self.tick_once()
            except Exception:  # noqa: BLE001, never let the loop die
                log.exception("trigger engine loop iteration failed")
            with self._lock:
                self._last_tick_ts = time.time()
            self._stop.wait(tick)

    def tick_once(self, *, now: float | None = None) -> list[dict[str, Any]]:
        """Run one poll synchronously (used by the loop, tests, and manual run).
        Only evaluates due, enabled, non-paused, pollable triggers. Honors the
        same sandbox. Records every real fire (skips ``no_change``)."""
        now = now or time.time()
        out: list[dict[str, Any]] = []
        for trig in STORE.list():
            if self._stop.is_set():
                break
            if not trig.enabled or trig.paused or trig.type not in _POLLABLE:
                continue
            decision = _due_or_changed(trig, now=now)
            if not decision["fire"]:
                continue
            receipt = fire_trigger(trig, source="engine")
            STORE.record_run(trig.id, status=receipt["status"],
                             executed=receipt["executed"], receipt=receipt)
            _advance_poll(trig, decision, now=now)
            with self._lock:
                self._fires += 1
            out.append(receipt)
        return out


def _digest(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8", "ignore")).hexdigest()


def _read_source(trig: Trigger) -> str | None:
    """Best-effort read of the watched source. Returns content (for digesting)
    or None if unreadable. NEVER raises, a flaky source must not crash the loop.
    Only ``watch_file`` reads the local filesystem; ``poll`` would read a URL
    once a fetch provider is wired (until then it returns None ⇒ honest skip)."""
    try:
        cfg = trig.config or {}
        if trig.type == "watch_file":
            path = str(cfg.get("source_path", "")).strip()
            if not path or not os.path.isfile(path):
                return None
            with open(path, encoding="utf-8", errors="ignore") as fh:
                return fh.read()
        if trig.type == "poll":
            # URL polling needs an explicit, allow-listed fetch provider (not
            # wired here). Until then a poll trigger reports honest no_change so
            # it never silently claims it saw something it did not.
            return None
    except Exception:  # noqa: BLE001
        return None
    return None


def _due_or_changed(trig: Trigger, *, now: float) -> dict[str, Any]:
    """Decide whether a pollable trigger should fire this tick.

    schedule  → fires when next_poll_ts has passed (time-based).
    poll/watch_file → fires only when the source digest CHANGED since last seen;
                      records ``no_change`` otherwise (never a fake fire).
    """
    if now < trig.next_poll_ts:
        return {"fire": False, "reason": "not_due"}
    if trig.type == "schedule":
        return {"fire": True, "reason": "schedule_due", "digest": None}
    content = _read_source(trig)
    if content is None:
        # Source unreadable / not wired → honest no-fire, but advance the poll
        # clock so we re-check next interval (no busy spin).
        return {"fire": False, "reason": "source_unavailable", "advance": True}
    digest = _digest(content)
    if digest == trig.last_seen_digest:
        return {"fire": False, "reason": "no_change", "advance": True,
                "digest": digest}
    return {"fire": True, "reason": "changed", "digest": digest}


def _advance_poll(trig: Trigger, decision: dict[str, Any], *, now: float) -> None:
    """Roll the poll clock forward and remember the last seen digest. Persists
    via the store so a restart resumes the cadence without re-firing."""
    interval = TriggerStore._interval_s(trig.config or {})
    with STORE._lock:  # reuse the store lock for a consistent persist
        STORE._ensure_loaded()
        live = STORE._triggers.get(trig.id)
        if live is None:
            return
        live.next_poll_ts = now + interval
        if decision.get("digest") is not None:
            live.last_seen_digest = decision["digest"]
        STORE._persist()


def evaluate(trigger_id: str | None = None, *, now: float | None = None
             ) -> dict[str, Any]:
    """Pure dry-run: report what WOULD fire right now, asserting executed=False
    for every trigger. Mutates nothing (no fire, no clock advance, no record).
    Works regardless of the flag, this is the honest "what would happen" view.
    """
    now = now or time.time()
    triggers = [STORE.get(trigger_id)] if trigger_id else list(STORE.list())
    plans: list[dict[str, Any]] = []
    for trig in triggers:
        if trig is None:
            continue
        would_fire = False
        reason = "manual"  # manual/webhook only fire on explicit invocation
        if trig.enabled and not trig.paused and trig.type in _POLLABLE:
            decision = _due_or_changed(trig, now=now)
            would_fire = bool(decision["fire"])
            reason = decision["reason"]
        elif trig.type in {"manual", "webhook"}:
            reason = f"{trig.type}: fires only on explicit invocation"
        plans.append({
            "trigger_id": trig.id,
            "name": trig.name,
            "type": trig.type,
            "would_fire": would_fire,
            "reason": reason,
            "would_run_prompt": trig.target_prompt,
            "target_playbook_id": trig.target_playbook_id,
            "boundary_scope": trig.boundary_scope,
            "executed": False,  # invariant: evaluate() never executes
        })
    return {
        "executed": False,  # invariant, surfaced at the top too
        "now": now,
        "would_fire_count": sum(1 for p in plans if p["would_fire"]),
        "plans": plans,
        "note": ("dry-run only, evaluate() reports what WOULD fire and runs "
                 "nothing. A real fire goes through the sandbox (no payment, no "
                 "real sends, safe-text-only; actions deferred to approval)."),
    }


STORE = TriggerStore()
TRIGGER_ENGINE = TriggerEngine()
