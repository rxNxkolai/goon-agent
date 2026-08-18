"""Tool-output limiter — caps, dedupes, redacts, artifacts."""

from __future__ import annotations

from app.services.tool_output_limiter import limit


def test_small_output_untouched():
    o = limit("hello world", persist=False)
    assert o.truncated is False
    assert o.artifact_ref is None
    assert "hello world" in o.summary


def test_large_output_capped_with_marker():
    o = limit("A" * 20_000, persist=False)
    assert o.truncated is True
    assert "truncated by Vance" in o.summary
    assert o.kept_chars < o.original_chars
    assert 0 < o.ratio < 1


def test_dedupes_repeated_lines():
    text = "\n".join(["same line"] * 50)
    o = limit(text, persist=False)
    assert o.summary.count("same line") == 1


def test_redacts_secrets_in_summary():
    o = limit("token: Bearer abcdef123456 and sk-deadbeef12345678", persist=False)
    assert "abcdef123456" not in o.summary
    assert "[REDACTED]" in o.summary or "sk-[REDACTED]" in o.summary


def test_huge_output_persisted_as_artifact(tmp_path, monkeypatch):
    import app.services.tool_output_limiter as tol
    monkeypatch.setattr(tol, "_STORAGE", tmp_path)
    o = tol.limit("X" * 9000, kind="browser", persist=True)
    assert o.artifact_ref is not None
    assert (tmp_path / o.artifact_ref).is_file()
