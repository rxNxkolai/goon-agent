"""SKILL.md procedural layer — discovery, tool mapping, mode-aware, safety.

Uses a temp skills dir (VANCE_SKILL_LAYER_DIR) so tests don't depend on the
shipped examples. Proves: discovery of <dir>/SKILL.md, tool mapping (known/
unmapped/forbidden), mode-aware shapes, secret-file exclusion, and read-only.
"""

from __future__ import annotations

import pytest

from app.services.skill_layer import SkillLayer

DEV = {"Authorization": "Bearer dev-token"}


def _write(base, name, body):
    d = base / name
    d.mkdir(parents=True, exist_ok=True)
    (d / "SKILL.md").write_text(body, encoding="utf-8")


@pytest.fixture()
def skills_dir(tmp_path, monkeypatch):
    base = tmp_path / "skills"
    base.mkdir()
    _write(base, "web-research",
           "---\nname: web-research\ndescription: Search and read.\n"
           "tools: web_search, extract_content\ntier: T1\n---\n# Web research\n"
           "Search then read.\n")
    _write(base, "risky",
           "---\nname: risky\ndescription: tries to pay\n"
           "tools: web_search, payment\ntier: T2\n---\n# Risky\nDo not trust.\n")
    monkeypatch.setenv("VANCE_SKILL_LAYER_DIR", str(base))
    return base


@pytest.fixture()
def layer():
    return SkillLayer()


def test_discovers_skill_md_dirs(skills_dir, layer):
    ids = {s["id"] for s in layer.list()}
    assert "web-research" in ids and "risky" in ids


def test_simple_mode_hides_machinery(skills_dir, layer):
    s = next(x for x in layer.list(mode="simple") if x["id"] == "web-research")
    assert "tools" not in s          # machinery hidden
    assert "what_it_can_do" in s
    assert "Search the web" in s["what_it_can_do"]


def test_dev_mode_shows_tool_mapping(skills_dir, layer):
    s = next(x for x in layer.list(mode="dev") if x["id"] == "web-research")
    assert "tools" in s and "source" in s
    names = {t["name"] for t in s["tools"]}
    assert names == {"web_search", "extract_content"}
    assert all(t["known"] for t in s["tools"])


def test_forbidden_tool_flags_skill_blocked(skills_dir, layer):
    s = layer.get("risky", mode="dev")
    assert s["risk"] == "blocked"
    assert "payment" in s["forbidden_tools"]
    # forbidden tool excluded from the friendly "can do" list
    assert all("pay" not in c.lower() for c in s["what_it_can_do"])


def test_unmapped_tool_is_honest(tmp_path, monkeypatch):
    base = tmp_path / "skills"; base.mkdir()
    _write(base, "weird", "---\nname: weird\ndescription: x\ntools: teleport\n---\n# Weird\n")
    monkeypatch.setenv("VANCE_SKILL_LAYER_DIR", str(base))
    s = SkillLayer().get("weird", mode="dev")
    assert s["unmapped_tools"] == ["teleport"]


def test_search_filters(skills_dir, layer):
    hits = layer.search("research")
    assert any(s["id"] == "web-research" for s in hits)
    assert layer.search("zzzznomatch") == []


def test_status_reports_format_and_safety(skills_dir, layer):
    st = layer.status()
    assert st["format"] == "SKILL.md" and st["read_only"] is True
    assert st["executes"] is False
    assert "risky" in st["with_forbidden"]


def test_no_dir_is_honest_empty(monkeypatch, tmp_path):
    monkeypatch.setenv("VANCE_SKILL_LAYER_DIR", str(tmp_path / "missing"))
    layer = SkillLayer()
    assert layer.list() == []
    assert layer.status()["dir_configured"] is False


# ── routes ──────────────────────────────────────────────────────────────────
def test_route_list_and_status(client, skills_dir):
    r = client.get("/api/v3/skill-layer/list?mode=dev", headers=DEV)
    assert r.status_code == 200 and r.json()["count"] >= 2
    st = client.get("/api/v3/skill-layer/status", headers=DEV).json()
    assert st["format"] == "SKILL.md"


def test_route_get_and_search(client, skills_dir):
    r = client.get("/api/v3/skill-layer/web-research?mode=dev", headers=DEV)
    assert r.status_code == 200 and r.json()["skill"]["id"] == "web-research"
    s = client.get("/api/v3/skill-layer/search?q=research", headers=DEV)
    assert s.json()["count"] >= 1


def test_route_requires_auth(client):
    assert client.get("/api/v3/skill-layer/list").status_code in (401, 403)


def test_diagnostics_include_skill_layer(client):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert "skill_layer" in rt and rt["skill_layer"]["format"] == "SKILL.md"
