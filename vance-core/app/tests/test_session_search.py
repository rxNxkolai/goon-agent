"""Session transcript recall (Hermes session_search pattern) — zero-LLM.

Fresh temp store per test. Proves: record + DISCOVERY window, SCROLL anchoring,
BROWSE recency, lineage dedupe, honest-empty, and the route surface.
"""

from __future__ import annotations

import pytest

from app.services.session_search import SessionTranscriptStore

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def store(tmp_path):
    return SessionTranscriptStore(tmp_path / "sessions.db")


def _seed_session(store, sid, turns, *, lineage_id=None, title=None):
    for role, content in turns:
        store.record(sid, role, content, lineage_id=lineage_id, title=title)


def test_record_and_status(store):
    assert store.record("s1", "user", "hello world") is not None
    assert store.record("s1", "assistant", "hi there") is not None
    st = store.status()
    assert st["backend"] in ("fts5", "like")
    assert st["messages"] == 2 and st["sessions"] == 1
    assert st["zero_llm"] is True


def test_record_rejects_empty(store):
    assert store.record("s1", "user", "   ") is None
    assert store.record("", "user", "content") is None


def test_discovery_returns_session_with_context_window(store):
    _seed_session(store, "s1", [
        ("user", "I want to plan a trip to Tokyo"),
        ("assistant", "Here is a draft itinerary for Tokyo"),
        ("user", "add a day in Kyoto too"),
        ("assistant", "Updated the plan with Kyoto"),
    ], title="Tokyo trip")
    _seed_session(store, "s2", [
        ("user", "fix my python bug"),
        ("assistant", "the bug was a typo"),
    ])
    res = store.discovery("Kyoto", window=1)
    assert len(res) == 1
    hit = res[0]
    assert hit["session_id"] == "s1"
    assert hit["title"] == "Tokyo trip"
    # window includes the matched message + neighbors (zero-LLM, real content)
    contents = " ".join(m["content"] for m in hit["window"])
    assert "Kyoto" in contents
    assert hit["message_count"] == 4


def test_discovery_empty_query_is_empty(store):
    _seed_session(store, "s1", [("user", "anything")])
    assert store.discovery("") == []
    assert store.discovery("nonexistentterm") == []


def test_scroll_anchored_window(store):
    for i in range(10):
        store.record("s1", "user", f"message number {i}")
    full = store.scroll("s1")  # tail
    assert full["found"] is True
    assert full["has_more_before"] is True
    assert full["has_more_after"] is False
    anchor = full["messages"][0]["id"]
    win = store.scroll("s1", anchor_id=anchor, before=2, after=2)
    assert win["anchor_id"] == anchor
    assert len(win["messages"]) <= 5


def test_scroll_unknown_session_is_honest(store):
    out = store.scroll("does-not-exist")
    assert out["found"] is False and out["messages"] == []


def test_browse_recent_sessions_newest_first(store):
    _seed_session(store, "s1", [("user", "first session")])
    _seed_session(store, "s2", [("user", "second session")])
    rows = store.browse()
    assert [r["session_id"] for r in rows][:2] == ["s2", "s1"]
    assert rows[0]["first_user"].startswith("second")


def test_lineage_dedupe_collapses_to_newest(store):
    # Two sessions share a lineage (e.g. a resumed/continued task).
    _seed_session(store, "s_old", [("user", "draft the report about widgets")],
                  lineage_id="line_A")
    _seed_session(store, "s_new", [("user", "continue the report about widgets")],
                  lineage_id="line_A")
    res = store.discovery("widgets")
    # collapsed to one lineage representative (the newest = s_new)
    assert len(res) == 1
    assert res[0]["session_id"] == "s_new"
    browse = store.browse()
    assert len([r for r in browse if r["lineage_id"] == "line_A"]) == 1


def test_lineage_dedupe_can_be_disabled(store):
    _seed_session(store, "s_old", [("user", "alpha topic")], lineage_id="L")
    _seed_session(store, "s_new", [("user", "alpha topic")], lineage_id="L")
    res = store.discovery("alpha", dedupe_lineage=False)
    assert len(res) == 2


# ── route surface ──────────────────────────────────────────────────────────
def test_route_browse_mode(client):
    r = client.get("/api/v3/memory/sessions/search?mode=browse", headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] == "browse" and "results" in body


def test_route_discovery_mode(client):
    r = client.get("/api/v3/memory/sessions/search?q=test&mode=discovery",
                   headers=DEV)
    assert r.status_code == 200 and r.json()["mode"] == "discovery"


def test_route_requires_auth(client):
    r = client.get("/api/v3/memory/sessions/search?mode=browse")
    assert r.status_code in (401, 403)


def test_diagnostics_include_session_transcripts(client):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert "session_transcripts" in rt
    assert rt["session_transcripts"]["backend"] in ("fts5", "like", "unavailable")
    assert rt["session_transcripts"]["zero_llm"] is True
