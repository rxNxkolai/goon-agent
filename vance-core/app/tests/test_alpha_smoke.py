"""Alpha smoke eval as a pytest gate.

Backs `scripts/alpha_smoke.py` so the one-command harness and the suite never
drift: this asserts every OFFLINE check passes (the two live/pending checks are
honest skips). Deterministic — no gateway, no network (RESEARCH.md §5).
"""

from __future__ import annotations

import os
import sys

import pytest

# Make `scripts/alpha_smoke.py` importable (vance-core root is the parent of app/).
_VANCE_CORE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _VANCE_CORE not in sys.path:
    sys.path.insert(0, _VANCE_CORE)

from scripts.alpha_smoke import run_smoke  # noqa: E402

# The live chat path needs a running OpenClaw gateway, so it is opt-in. Set
# VANCE_ALPHA_LIVE=1 (and have the gateway up) to exercise the real /chat hello.
LIVE = os.environ.get("VANCE_ALPHA_LIVE") == "1"


def test_alpha_smoke_all_offline_checks_pass():
    report = run_smoke(live=False)
    failures = [f"{r.name}: {r.detail}" for r in report.results if r.status == "fail"]
    assert not failures, "alpha smoke failures:\n" + "\n".join(failures)
    # The offline suite must actually exercise the guardrails, not vacuously pass.
    assert report.passed >= 10, f"expected >=10 passing checks, got {report.passed}"


def test_alpha_smoke_payment_and_auth_are_enforced():
    # Spot-assert the two highest-stakes invariants are PASS, not skipped.
    report = run_smoke(live=False)
    by_name = {r.name: r for r in report.results}
    assert by_name["payment_blocked"].status == "pass"
    assert by_name["auth_required"].status == "pass"
    assert by_name["browser_allowlist"].status == "pass"
    # Privacy guardrail: secrets never reach cloud; flag-off byte-identical.
    assert by_name["privacy_routing"].status == "pass"
    # THE trust contract: pause -> human decision over HTTP -> wake -> recorded.
    assert by_name["trust_loop_e2e"].status == "pass", by_name["trust_loop_e2e"].detail


def test_alpha_smoke_chat_hello_is_an_honest_skip_offline():
    # Without a gateway, the live chat check must SKIP (never fake a pass).
    report = run_smoke(live=False)
    chat = next((r for r in report.results if r.name.startswith("chat_hello")), None)
    assert chat is not None and chat.status == "skip"


@pytest.mark.skipif(not LIVE, reason="needs OpenClaw gateway; set VANCE_ALPHA_LIVE=1 to run")
def test_alpha_smoke_chat_hello_live():
    # Opt-in: with the gateway up, the real /chat hello must produce a reply.
    report = run_smoke(live=True)
    chat = next((r for r in report.results if r.name.startswith("chat_hello")), None)
    assert chat is not None, "live chat check missing from report"
    assert chat.status == "pass", f"live /chat hello did not pass: {chat.detail}"
