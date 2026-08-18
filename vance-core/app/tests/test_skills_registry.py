"""Skills registry tests — read-only, safe enumeration.

Built-ins come from app/prompts/agent_*.md; an optional user dir is scanned with
path confinement and dotfile/size guards. The registry never executes a skill and
never returns a prompt body.
"""

from __future__ import annotations

import os
import tempfile

import pytest

DEV = {"Authorization": "Bearer dev-token"}


def _fresh_registry(monkeypatch, user_dir: str | None = None):
    if user_dir is not None:
        monkeypatch.setenv("VANCE_SKILLS_DIR", user_dir)
    else:
        monkeypatch.delenv("VANCE_SKILLS_DIR", raising=False)
    import importlib
    from app.services import skills_registry as m
    importlib.reload(m)
    return m.SKILLS_REGISTRY


def test_builtins_enumerate_agent_skills(monkeypatch):
    reg = _fresh_registry(monkeypatch)
    skills = reg.list()
    ids = {s.id for s in skills}
    # agent_vance + agent_echo ship in app/prompts.
    assert "agent_vance" in ids
    assert "agent_echo" in ids
    vance = reg.get("agent_vance")
    assert vance is not None
    assert vance.source == "builtin"
    assert vance.title and vance.description  # parsed from the heading
    assert vance.risk in {"safe", "low", "medium", "high"}


def test_internal_machinery_prompts_are_not_skills(monkeypatch):
    reg = _fresh_registry(monkeypatch)
    ids = {s.id for s in reg.list()}
    # planner/router/etc. are internal — must NOT be exposed as user skills.
    assert "planner" not in ids
    assert "router" not in ids
    assert "risk_classifier" not in ids


def test_metadata_only_no_prompt_body(monkeypatch):
    reg = _fresh_registry(monkeypatch)
    s = reg.get("agent_vance")
    assert not hasattr(s, "body")
    assert "body" not in s.public()


def test_user_dir_scanned_with_guards(monkeypatch):
    with tempfile.TemporaryDirectory() as d:
        # a valid user skill
        with open(os.path.join(d, "my_skill.md"), "w", encoding="utf-8") as fh:
            fh.write("---\nname: my_skill\ntier: T1\n---\n# My Skill — does a thing\n")
        # a dotfile that must be ignored
        with open(os.path.join(d, ".secret.md"), "w", encoding="utf-8") as fh:
            fh.write("---\nname: secret\n---\n# secret\n")
        reg = _fresh_registry(monkeypatch, user_dir=d)
        ids = {s.id for s in reg.list()}
        assert "my_skill" in ids
        assert "secret" not in ids  # dotfile skipped
        user = reg.get("my_skill")
        assert user.source == "user" and user.description == "does a thing"


def test_status_reports_read_only(monkeypatch):
    reg = _fresh_registry(monkeypatch)
    st = reg.status()
    assert st["read_only"] is True
    assert st["builtin"] >= 2
    assert st["ok"] is True


# --- route surface ----------------------------------------------------------

def test_skills_routes(client, monkeypatch):
    monkeypatch.delenv("VANCE_SKILLS_DIR", raising=False)
    import importlib
    from app.services import skills_registry as m
    importlib.reload(m)

    listed = client.get("/api/v3/skills/list", headers=DEV)
    assert listed.status_code == 200
    body = listed.json()
    assert body["read_only"] is True and body["count"] >= 2

    one = client.get("/api/v3/skills/agent_vance", headers=DEV)
    assert one.status_code == 200
    assert one.json()["skill"]["id"] == "agent_vance"

    missing = client.get("/api/v3/skills/nope_not_a_skill", headers=DEV)
    assert missing.status_code == 404

    # auth required
    assert client.get("/api/v3/skills/list").status_code in (401, 403)
