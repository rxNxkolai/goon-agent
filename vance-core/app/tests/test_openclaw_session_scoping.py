"""Strict session-event scoping (no cross-session bleed) + readiness.

Frame shapes mirror the pinned OpenClaw protocol: emitted events carry
`sessionKey` (sessions/agent/logs-chat/exec-approvals schemas); the
create/send param form is `key`.
"""

from __future__ import annotations

from app.services import openclaw_session as ocs
from app.services.openclaw_session import _event_in_scope


def test_in_scope_only_when_sessionkey_matches():
    k = "vance:oc:t1:abcd1234"
    assert _event_in_scope("session.tool", {"sessionKey": k}, k) is True
    assert _event_in_scope("session.message", {"key": k}, k) is True
    assert _event_in_scope("agent", {"sessionKey": k}, k) is True
    assert _event_in_scope("chat", {"sessionKey": k}, k) is True
    assert _event_in_scope("exec.approval.requested", {"sessionKey": k}, k) is True


def test_canonical_key_accepted_via_accept_set():
    """OpenClaw emits agent/session events under a CANONICAL key
    (e.g. agent:main:<id>), not our raw create key. Events whose id is
    in the resolved accept-set for THIS session are in scope."""
    k = "vance:oc:t1:abcd1234"
    canon = "agent:main:vance-xyz"
    acc = {k, canon, "sess-9"}
    assert _event_in_scope("session.message", {"sessionKey": canon}, k, acc) is True
    assert _event_in_scope("chat", {"sessionKey": canon}, k, acc) is True
    assert _event_in_scope("agent", {"sessionId": "sess-9"}, k, acc) is True
    # still strict: an id NOT in the accept-set is dropped
    assert _event_in_scope("session.message",
                           {"sessionKey": "agent:main:other"}, k, acc) is False
    # no-id session event still dropped even with an accept-set
    assert _event_in_scope("session.message", {}, k, acc) is False
    # non-session events never consumed regardless of accept-set
    assert _event_in_scope("heartbeat", {"sessionKey": canon}, k, acc) is False


def test_other_session_events_are_dropped():
    k = "vance:oc:t1:abcd1234"
    other = "vance:oc:t2:zzzz9999"
    assert _event_in_scope("session.tool", {"sessionKey": other}, k) is False
    assert _event_in_scope("agent", {"sessionKey": other}, k) is False
    # session-scoped event with NO id → DROPPED (never mis-attributed)
    assert _event_in_scope("session.message", {}, k) is False
    assert _event_in_scope("chat", {"text": "hi"}, k) is False


def test_non_session_events_not_consumed():
    k = "vance:oc:t1:abcd1234"
    assert _event_in_scope("heartbeat", {}, k) is False
    assert _event_in_scope("connect.challenge", {"nonce": "x"}, k) is False
    assert _event_in_scope("tick", {"ts": 1}, k) is False


def test_readiness_reason_is_actionable_for_api_provider(monkeypatch):
    """API provider configured but key missing → precise, no-Ollama text."""
    monkeypatch.setattr(ocs.OPENCLAW_WS, "status", lambda: {"connected": True})
    monkeypatch.setattr(ocs, "_read_provider_config",
                        lambda: ("openai", "https://api.openai.com/v1",
                                 "gpt-4o-mini", "OPENAI_API_KEY"))
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    # Machine-independence: a real ~/.openclaw on the dev box may hold a
    # usable oauth/token profile (which legitimately makes the loop ready).
    # This test asserts the NO-AUTH-AT-ALL message, so pin profiles to none.
    monkeypatch.setattr(ocs, "_profile_auth", lambda api: None)
    r = ocs.readiness()
    assert r.ready is False
    assert r.model_provider == "openai"
    assert "ollama" not in r.reason.lower()       # Ollama text removed
    assert "OPENAI_API_KEY" in r.reason            # names the env var
    assert "[MISSING]" in r.reason                 # honest key presence
    assert "Configure API provider" in r.reason    # actionable


def test_readiness_reason_when_key_set_but_unreachable(monkeypatch):
    monkeypatch.setattr(ocs.OPENCLAW_WS, "status", lambda: {"connected": True})
    monkeypatch.setattr(ocs, "_read_provider_config",
                        lambda: ("openai", "https://api.openai.com/v1",
                                 "gpt-4o-mini", "OPENAI_API_KEY"))
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-not-real")
    monkeypatch.setattr(ocs, "_probe_provider", lambda api, base: False)
    r = ocs.readiness()
    assert r.ready is False
    assert r.key_present is True
    assert "[SET]" in r.reason
    assert "not reachable" in r.reason
    assert "ollama" not in r.reason.lower()


def test_provider_config_parser_handles_missing(tmp_path, monkeypatch):
    monkeypatch.setattr(ocs, "_OPENCLAW_CONFIG", tmp_path / "nope.json")
    assert ocs._read_provider_config() == (None, None, None, None)


def test_status_never_leaks_token(monkeypatch):
    monkeypatch.setattr(ocs.OPENCLAW_WS, "status", lambda: {"connected": True})
    monkeypatch.setattr(ocs, "_read_provider_config",
                        lambda: ("openai", "https://api.openai.com/v1",
                                 "gpt-4o-mini", "OPENAI_API_KEY"))
    monkeypatch.setattr(ocs, "_probe_provider", lambda a, b: False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-secret-value-should-not-appear")
    s = ocs.OPENCLAW_SESSION.status()
    blob = str(s)
    # presence only — never the raw key value
    assert s["api_key_present"] in {"[SET]", "[MISSING]"}
    assert s["api_key_env_var"] == "OPENAI_API_KEY"
    assert "sk-secret-value-should-not-appear" not in blob
    assert "Bearer" not in blob
    assert "apikey" not in blob.lower()
    assert "OPENCLAW_GATEWAY_TOKEN" not in blob
