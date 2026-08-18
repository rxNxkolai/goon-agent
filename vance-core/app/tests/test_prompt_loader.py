"""Prompt loader — loads required prompts, versions, fails cleanly."""

from __future__ import annotations

import pytest

from app.services.prompt_loader import (
    REQUIRED,
    PromptLoader,
    PromptNotFoundError,
)


def test_all_required_prompts_load_with_versions():
    versions = PromptLoader().validate_all()
    assert set(versions) == set(REQUIRED)
    assert all(v >= 1 for v in versions.values())


def test_prompt_has_body_and_tier():
    p = PromptLoader().load("planner")
    assert p.version == 1
    assert p.tier == "T2"
    assert "Safety invariants" in p.body
    assert "---" not in p.body.split("\n")[0]  # frontmatter stripped


def test_missing_prompt_fails_clearly():
    with pytest.raises(PromptNotFoundError):
        PromptLoader().load("does_not_exist")


def test_cache_returns_same_object():
    pl = PromptLoader()
    assert pl.load("router") is pl.load("router")


def test_status_ok():
    s = PromptLoader().status()
    assert s["ok"] is True
    assert s["count"] == len(REQUIRED)
