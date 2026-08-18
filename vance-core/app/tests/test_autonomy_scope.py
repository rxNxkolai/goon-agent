"""Governor core tests: AutonomyScope rules, kill switch, autonomy routes.

scope_allows is pure (no I/O), so rule tests are direct function calls with
frozen timestamps. The kill switch persists to a JSON file overridable via
VANCE_AUTONOMY_PAUSE_FILE, so every test points it at a tmp file and never
touches app/storage/. Route tests reuse the shared TestClient fixture and
dev-token auth from conftest.
"""

from __future__ import annotations

import importlib
import time

import pytest

from app.services.autonomy_scope import (
    DEFAULT_STRICT,
    AutonomyScope,
    scope_allows,
    scope_from_dict,
    scopes_enabled,
)
from app.tests.conftest import DEV

ALL_MODES = ("strict", "balanced", "scoped_autonomy", "full_autonomy_with_caps")


def _ts(hour: int) -> float:
    """Epoch seconds for a fixed local date at the given hour."""
    return time.mktime((2026, 7, 12, hour, 0, 0, 0, 0, -1))


# --- hard rules: payment + blocked never allowed ------------------------------

@pytest.mark.parametrize("mode", ALL_MODES)
def test_payment_never_allowed(mode):
    scope = AutonomyScope(mode=mode, action_allowlist=["purchase", "send_email"])
    allowed, reason = scope_allows(
        scope, risk_level="medium", action_type="purchase",
        payment_related=True, send_or_delete=False)
    assert allowed is False
    assert reason == "payment_hard_block"


@pytest.mark.parametrize("mode", ALL_MODES)
def test_blocked_never_allowed(mode):
    scope = AutonomyScope(mode=mode, action_allowlist=["dangerous_shell"])
    allowed, reason = scope_allows(
        scope, risk_level="blocked", action_type="dangerous_shell",
        payment_related=False, send_or_delete=False)
    assert allowed is False
    assert reason == "risk_blocked"


# --- high risk: allowlist AND scoped/full mode required ------------------------

@pytest.mark.parametrize("mode", ("scoped_autonomy", "full_autonomy_with_caps"))
def test_high_allowed_when_allowlisted_in_scoped_modes(mode):
    scope = AutonomyScope(mode=mode, action_allowlist=["browser_click"])
    allowed, reason = scope_allows(
        scope, risk_level="high", action_type="browser_click",
        payment_related=False, send_or_delete=False)
    assert allowed is True
    assert reason == "high_allowlisted"


@pytest.mark.parametrize("mode", ("scoped_autonomy", "full_autonomy_with_caps"))
def test_high_denied_when_not_allowlisted(mode):
    scope = AutonomyScope(mode=mode, action_allowlist=["summarize"])
    allowed, reason = scope_allows(
        scope, risk_level="high", action_type="browser_click",
        payment_related=False, send_or_delete=False)
    assert allowed is False
    assert reason == "high_not_allowlisted"


@pytest.mark.parametrize("mode", ("strict", "balanced"))
def test_high_denied_in_low_modes_even_when_allowlisted(mode):
    scope = AutonomyScope(mode=mode, action_allowlist=["browser_click"])
    allowed, _ = scope_allows(
        scope, risk_level="high", action_type="browser_click",
        payment_related=False, send_or_delete=False)
    assert allowed is False


# --- per-mode risk thresholds ---------------------------------------------------

def test_strict_allows_nothing_beyond_safe():
    allowed, reason = scope_allows(
        DEFAULT_STRICT, risk_level="safe", action_type="summarize",
        payment_related=False, send_or_delete=False)
    assert (allowed, reason) == (True, "strict_safe")
    for level in ("medium", "high"):
        allowed, _ = scope_allows(
            DEFAULT_STRICT, risk_level=level, action_type="summarize",
            payment_related=False, send_or_delete=False)
        assert allowed is False


def test_balanced_allows_safe_and_medium_only():
    scope = AutonomyScope(mode="balanced")
    for level, expect in (("safe", True), ("medium", True), ("high", False)):
        allowed, _ = scope_allows(
            scope, risk_level=level, action_type="summarize",
            payment_related=False, send_or_delete=False)
        assert allowed is expect


def test_scoped_allows_safe_and_medium_without_allowlist():
    scope = AutonomyScope(mode="scoped_autonomy")
    for level in ("safe", "medium"):
        allowed, _ = scope_allows(
            scope, risk_level=level, action_type="summarize",
            payment_related=False, send_or_delete=False)
        assert allowed is True


def test_unknown_risk_level_fails_closed():
    scope = AutonomyScope(mode="full_autonomy_with_caps",
                          action_allowlist=["summarize"])
    allowed, reason = scope_allows(
        scope, risk_level="mystery", action_type="summarize",
        payment_related=False, send_or_delete=False)
    assert allowed is False
    assert reason == "unknown_risk_level"


# --- send_or_delete: explicit allowlist entry required in every mode ------------

@pytest.mark.parametrize("mode", ALL_MODES)
def test_send_or_delete_requires_allowlist_entry_in_every_mode(mode):
    scope = AutonomyScope(mode=mode, action_allowlist=[])
    allowed, reason = scope_allows(
        scope, risk_level="safe", action_type="send_email",
        payment_related=False, send_or_delete=True)
    assert allowed is False
    assert reason == "send_or_delete_not_allowlisted"


@pytest.mark.parametrize("mode", ("strict", "balanced"))
def test_send_or_delete_denied_in_low_modes_even_when_allowlisted(mode):
    scope = AutonomyScope(mode=mode, action_allowlist=["send_email"])
    allowed, reason = scope_allows(
        scope, risk_level="safe", action_type="send_email",
        payment_related=False, send_or_delete=True)
    assert allowed is False
    assert reason == "send_or_delete_requires_scoped_mode"


def test_send_or_delete_allowlisted_allowed_in_scoped_mode():
    scope = AutonomyScope(mode="scoped_autonomy", action_allowlist=["send_email"])
    allowed, _ = scope_allows(
        scope, risk_level="high", action_type="send_email",
        payment_related=False, send_or_delete=True)
    assert allowed is True


# --- time window -----------------------------------------------------------------

def test_time_window_blocks_outside_hours():
    scope = AutonomyScope(mode="scoped_autonomy",
                          window_start_hour=6, window_end_hour=22)
    allowed, reason = scope_allows(
        scope, risk_level="safe", action_type="summarize",
        payment_related=False, send_or_delete=False, now_ts=_ts(3))
    assert allowed is False
    assert reason == "outside_time_window"


def test_time_window_allows_inside_hours():
    scope = AutonomyScope(mode="scoped_autonomy",
                          window_start_hour=6, window_end_hour=22)
    allowed, _ = scope_allows(
        scope, risk_level="safe", action_type="summarize",
        payment_related=False, send_or_delete=False, now_ts=_ts(9))
    assert allowed is True


def test_time_window_wraps_midnight():
    scope = AutonomyScope(mode="scoped_autonomy",
                          window_start_hour=22, window_end_hour=6)
    ok_night, _ = scope_allows(
        scope, risk_level="safe", action_type="summarize",
        payment_related=False, send_or_delete=False, now_ts=_ts(23))
    ok_noon, reason = scope_allows(
        scope, risk_level="safe", action_type="summarize",
        payment_related=False, send_or_delete=False, now_ts=_ts(12))
    assert ok_night is True
    assert ok_noon is False
    assert reason == "outside_time_window"


def test_no_window_means_always():
    allowed, _ = scope_allows(
        DEFAULT_STRICT, risk_level="safe", action_type="summarize",
        payment_related=False, send_or_delete=False, now_ts=_ts(3))
    assert allowed is True


# --- scope_from_dict: tolerant parsing --------------------------------------------

def test_scope_from_dict_clamps_and_ignores_junk():
    s = scope_from_dict({
        "mode": "scoped_autonomy",
        "action_allowlist": ["read", 42, "summarize"],
        "max_cost_usd_per_run": -5.0,
        "max_runs_per_day": -3,
        "window_start_hour": 6,
        "window_end_hour": 99,
        "model_tier": "quantum_mainframe",
        "notify": "shout",
        "totally_junk_key": "ignored",
    })
    assert s.mode == "scoped_autonomy"
    assert s.action_allowlist == ["read", "summarize"]
    assert s.max_cost_usd_per_run == 0.01
    assert s.max_runs_per_day == 0
    assert s.window_start_hour == 6
    assert s.window_end_hour == 23
    assert s.model_tier == "eco_local"
    assert s.notify == "meaningful"
    assert not hasattr(s, "totally_junk_key")


def test_scope_from_dict_junk_mode_falls_back_to_strict():
    s = scope_from_dict({"mode": "yolo_mode"})
    assert s.mode == "strict"


def test_scope_from_dict_none_returns_default_strict():
    s = scope_from_dict(None)
    assert s is not DEFAULT_STRICT
    assert s.mode == "strict"
    assert s.action_allowlist == []
    assert s.max_cost_usd_per_run == pytest.approx(0.10)
    assert s.max_runs_per_day == 5
    assert s.window_start_hour is None
    assert s.window_end_hour is None
    assert s.model_tier == "eco_local"
    assert s.notify == "meaningful"


def test_scopes_enabled_reads_env(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "0")
    assert scopes_enabled() is False
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    assert scopes_enabled() is True
    monkeypatch.delenv("VANCE_AUTONOMY_SCOPES_ENABLED")
    assert scopes_enabled() is False


# --- kill switch ------------------------------------------------------------------

def _fresh_killswitch(tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE", str(tmp_path / "pause.json"))
    import app.services.autonomy_killswitch as ks
    importlib.reload(ks)
    return ks


def test_killswitch_pause_resume_roundtrip(tmp_path, monkeypatch):
    ks = _fresh_killswitch(tmp_path, monkeypatch)
    assert ks.paused() is False
    st = ks.pause_all("cap_reached")
    assert st["paused"] is True
    assert st["reason"] == "cap_reached"
    assert isinstance(st["since_ts"], float)
    assert ks.paused() is True
    st2 = ks.resume_all()
    assert st2["paused"] is False
    assert ks.paused() is False


def test_killswitch_survives_module_reload(tmp_path, monkeypatch):
    ks = _fresh_killswitch(tmp_path, monkeypatch)
    ks.pause_all("testing_persistence")
    ks2 = importlib.reload(ks)
    assert ks2.paused() is True
    assert ks2.status()["reason"] == "testing_persistence"
    ks2.resume_all()
    assert ks2.paused() is False


def test_killswitch_missing_file_means_not_paused(tmp_path, monkeypatch):
    ks = _fresh_killswitch(tmp_path, monkeypatch)
    assert ks.status() == {"paused": False, "reason": "", "since_ts": None}


# --- routes -----------------------------------------------------------------------

def test_autonomy_status_route(client, tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE", str(tmp_path / "pause.json"))
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "0")
    r = client.get("/api/v3/autonomy/status", headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] in ALL_MODES
    assert body["scopes_enabled"] is False
    assert body["killswitch"]["paused"] is False
    assert set(ALL_MODES) == set(body["supported_modes"])


@pytest.fixture()
def _pure_account_guard(monkeypatch):
    """In-memory ACCOUNT_BUDGET_GUARD: no persistence, clean totals, restored
    after the test (mirrors test_account_budget_wired hygiene)."""
    from app.services.account_budget import ACCOUNT_BUDGET_GUARD as guard
    prev_persist = guard._persist_enabled
    prev_loaded = guard._persisted_loaded
    guard._persist_enabled = False
    guard._persisted_loaded = True
    guard.reset()
    yield guard
    guard.reset()
    guard._persist_enabled = prev_persist
    guard._persisted_loaded = prev_loaded


def test_autonomy_status_omits_budget_without_cap(client, monkeypatch, _pure_account_guard):
    monkeypatch.delenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", raising=False)
    body = client.get("/api/v3/autonomy/status", headers=DEV).json()
    # No configured cap: the field must be absent so the ring never renders
    # on invented numbers.
    assert "account_budget" not in body


def test_autonomy_status_reports_account_budget(client, monkeypatch, _pure_account_guard):
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "15")
    _pure_account_guard.add_and_check("local", incoming_cost_usd=2.5)
    body = client.get("/api/v3/autonomy/status", headers=DEV).json()
    budget = body["account_budget"]
    assert budget["cap_usd"] == 15.0
    assert budget["month_usd"] == 2.5
    # The month key matches the ledger the engine records against.
    from app.services.account_budget import current_month
    assert budget["month"] == current_month()


def test_autonomy_status_requires_jwt(client):
    assert client.get("/api/v3/autonomy/status").status_code == 401


def test_autonomy_mode_route_sets_and_rejects(client):
    from app.services.approval_policy import APPROVAL_POLICY
    prev = APPROVAL_POLICY.mode()
    try:
        r = client.post("/api/v3/autonomy/mode", headers=DEV,
                        json={"mode": "balanced"})
        assert r.status_code == 200
        assert r.json()["mode"] == "balanced"
        bad = client.post("/api/v3/autonomy/mode", headers=DEV,
                          json={"mode": "yolo"})
        assert bad.status_code in (400, 422)
        assert APPROVAL_POLICY.mode() == "balanced"
    finally:
        APPROVAL_POLICY.set_mode(prev)


def test_pause_all_then_status_then_resume(client, tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE", str(tmp_path / "pause.json"))
    r = client.post("/api/v3/autonomy/pause-all", headers=DEV,
                    json={"reason": "founder_stop"})
    assert r.status_code == 200
    assert r.json()["killswitch"]["paused"] is True
    st = client.get("/api/v3/autonomy/status", headers=DEV).json()
    assert st["killswitch"]["paused"] is True
    assert st["killswitch"]["reason"] == "founder_stop"
    rr = client.post("/api/v3/autonomy/resume-all", headers=DEV, json={})
    assert rr.status_code == 200
    assert rr.json()["killswitch"]["paused"] is False
