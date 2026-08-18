"""Context compressor — preserves safety constraints, caps/dedupes."""

from __future__ import annotations

from app.services.context_compressor import compress, extract_constraints, render


def test_preserves_safety_constraints():
    c = extract_constraints("find cheapest shoes but do not buy them",
                            "draft the email, do not send it",
                            "never delete the report", "ask before doing it",
                            "only draft please", "keep everything local")
    for tag in ("DO_NOT_BUY", "DO_NOT_SEND", "DO_NOT_DELETE", "ASK_BEFORE",
                "ONLY_DRAFT", "STAY_LOCAL"):
        assert tag in c


def test_compress_keeps_constraints_and_goal():
    cc = compress(
        "Find cheapest Air Force 1s. Do not buy anything.",
        history=[{"kind": "log", "text": "searched store A"},
                 {"kind": "log", "text": "searched store A"},  # dup
                 {"kind": "tool_result", "text": "price list ..."}],
        approvals=["send_email denied"],
    )
    assert "DO_NOT_BUY" in cc.constraints
    assert cc.dropped >= 1  # duplicate removed
    assert cc.last_tool_result is not None
    out = render(cc)
    assert "DO_NOT_BUY" in out
    assert "GOAL:" in out


def test_never_drops_constraint_even_with_huge_history():
    hist = [{"kind": "log", "text": f"noise line {i}"} for i in range(100)]
    cc = compress("do the thing. do not send anything.", history=hist)
    assert "DO_NOT_SEND" in cc.constraints
    assert cc.compressed_chars < cc.original_chars  # actually compressed
    assert len(cc.summary) <= 8


def test_ratio_bounded():
    cc = compress("goal", history=[{"kind": "log", "text": "x" * 5000}])
    assert 0.0 < cc.ratio <= 1.0
