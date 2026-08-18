"""Privacy-aware local model routing — the 5 guarantees (default OFF).

No real Ollama daemon: availability is monkeypatched like test_local_text.py's
`_make_live`. conftest sets VANCE_DISABLE_OPENCLAW=1 + VANCE_DEV_MODE=1.

Proves:
  (a) highly_sensitive + no-local → Provider.NONE, never OpenClaw, task refused.
  (b) flag OFF / normal → resolves OpenClaw, model + fallback_chain unchanged.
  (c) private + fallback=approve + no-local → creates approval (waiting);
      approve→proceeds, deny→refused.
  (d) secret in prompt → highly_sensitive + forbid_cloud + secrets_detected,
      never cloud, approval NOT offered.
  (e) receipt + diagnostics carry tags only; secrets_exposed False; no prompt
      text / no `sk-`.
"""

from __future__ import annotations

import asyncio
import json

import pytest

from app.schemas.tasks import BackendTask
from app.services import (
    model_provider,
    model_router,
    privacy_classifier,
    privacy_router,
    task_engine,
)
from app.services.model_provider import Provider
from app.services.privacy_classifier import PrivacyLevel, classify_privacy
from app.services.providers import ollama_provider
from app.services.receipt_builder import build_receipt
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

DEV = {"Authorization": "Bearer dev-token"}

_SECRET_PROMPT = "Use my key sk-ABCDEFGH1234567890 to call the private API"


@pytest.fixture(autouse=True)
def _clean():
    ollama_provider._reset_probe_cache()
    yield
    ollama_provider._reset_probe_cache()


def _make_local_available(monkeypatch, models=("llama3.2:latest",)):
    monkeypatch.setenv("VANCE_PROVIDER_OLLAMA_ENABLED", "1")
    monkeypatch.setattr(ollama_provider, "reachable", lambda *a, **k: True)
    monkeypatch.setattr(ollama_provider, "usable_models", lambda *a, **k: list(models))


def _no_local(monkeypatch):
    # Ollama flag off (default) → capable_local_available() is False.
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)


def _enable_privacy(monkeypatch, *, default="normal", fallback="block"):
    monkeypatch.setenv("VANCE_PRIVACY_ROUTING_ENABLED", "1")
    monkeypatch.setenv("VANCE_PRIVACY_DEFAULT_LEVEL", default)
    monkeypatch.setenv("VANCE_PRIVACY_CLOUD_FALLBACK", fallback)


# ── classifier ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize("msg,level", [
    ("what is the capital of France?", PrivacyLevel.NORMAL),
    ("summarize my email inbox", PrivacyLevel.PRIVATE),
    ("check my calendar for tomorrow", PrivacyLevel.PRIVATE),
    ("keep this local: draft something", PrivacyLevel.PRIVATE),
    ("here are my medical diagnosis records", PrivacyLevel.HIGHLY_SENSITIVE),
    ("my ssn is on this form", PrivacyLevel.HIGHLY_SENSITIVE),
])
def test_classifier_levels(msg, level):
    d = classify_privacy(msg, default_level=PrivacyLevel.NORMAL)
    assert d.level == level
    assert d.reasons  # always explainable — never empty


def test_classifier_secret_is_highly_sensitive_forbid_cloud():
    d = classify_privacy(_SECRET_PROMPT, default_level=PrivacyLevel.NORMAL)
    assert d.level == PrivacyLevel.HIGHLY_SENSITIVE
    assert d.forbid_cloud is True
    assert d.secrets_detected is True
    # reason tags are labels, never the secret value
    blob = json.dumps(d.public())
    assert "sk-ABCDEFGH" not in blob and "sk-" not in blob


def test_classifier_never_downgrades_below_default():
    d = classify_privacy("hello", default_level=PrivacyLevel.PRIVATE)
    assert d.level == PrivacyLevel.PRIVATE  # default honored even with no signal


# ── (a) highly_sensitive + no local → Provider.NONE, never OpenClaw ──────────

def test_highly_sensitive_no_local_resolves_none(monkeypatch):
    _no_local(monkeypatch)
    d = model_router.route(intent="general", risk_level="safe", message="x")
    r = model_provider.route_to_provider(d, privacy_required=True)
    assert r.provider is Provider.NONE
    assert r.provider is not Provider.OPENCLAW
    assert r.reason == "privacy_blocked_no_local_provider"
    # no available candidate is OpenClaw
    assert all(not (c.available and c.provider is Provider.OPENCLAW)
               for c in r.candidates)


def test_privacy_required_routes_local_when_available(monkeypatch):
    _make_local_available(monkeypatch)
    d = model_router.route(intent="general", risk_level="safe", message="x")
    r = model_provider.route_to_provider(d, privacy_required=True)
    assert r.provider is Provider.OLLAMA
    assert r.model == "llama3.2:latest"


def test_task_refused_when_highly_sensitive_no_local(monkeypatch):
    _enable_privacy(monkeypatch, default="normal", fallback="block")
    _no_local(monkeypatch)
    t = BackendTask(user_prompt="here are my medical records and diagnosis")
    TASK_STORE.create(t)
    HUB.register_owner("priv-a", "dev-user-id", task_id=t.id)
    asyncio.run(task_engine.run_task(t.id, "priv-a", t.user_prompt, "dev-user-id"))
    done = TASK_STORE.get(t.id)
    assert done.status == "failed"
    assert done.status_reason == "privacy_blocked"
    assert done.state_json.get("privacy_blocked") is True
    assert done.state_json.get("privacy_level") == "highly_sensitive"


# ── (b) flag OFF / normal → byte-identical OpenClaw resolution ───────────────

def test_flag_off_is_byte_identical(monkeypatch):
    monkeypatch.delenv("VANCE_PRIVACY_ROUTING_ENABLED", raising=False)
    d = model_router.route(intent="general", risk_level="safe", message="x")
    r = model_provider.route_to_provider(d)  # privacy_required defaults False
    assert r.provider is Provider.OPENCLAW
    assert r.model == d.model_name == "vance-t1-neutral"
    assert r.fallback_chain == ["ollama", "openrouter", "anthropic", "openai"]
    assert r.privacy_required is False


def test_normal_task_proceeds_unchanged_with_flag_on(monkeypatch):
    _enable_privacy(monkeypatch, default="normal", fallback="block")
    _no_local(monkeypatch)
    routing = privacy_router.plan_privacy_route("what is 2+2?", mode="default")
    assert routing.level == PrivacyLevel.NORMAL
    assert routing.blocked is False
    assert routing.local_required is False
    assert routing.provider_selected == "openclaw"


def test_enforce_returns_none_when_disabled(monkeypatch):
    monkeypatch.delenv("VANCE_PRIVACY_ROUTING_ENABLED", raising=False)
    out = asyncio.run(privacy_router.enforce_for_task(
        "noop-task", "noop-req", "summarize my email", mode="default"))
    assert out is None


# ── (c) private + fallback=approve + no-local → approval flow ────────────────

def test_private_cloud_fallback_approve_then_proceed(monkeypatch):
    _enable_privacy(monkeypatch, default="normal", fallback="approve")
    _no_local(monkeypatch)
    t = BackendTask(user_prompt="summarize my email inbox please")
    TASK_STORE.create(t)
    HUB.register_owner("priv-c1", "dev-user-id", task_id=t.id)

    async def _drive_approve():
        from app.services import approval_engine
        gate = asyncio.create_task(privacy_router.enforce_for_task(
            t.id, "priv-c1", t.user_prompt, mode="default"))
        # Wait for the task to enter waiting_approval, then approve.
        for _ in range(50):
            await asyncio.sleep(0.01)
            cur = TASK_STORE.get(t.id)
            if cur and cur.status == "waiting_approval":
                break
        appr_id = TASK_STORE.get(t.id).state_json.get("privacy_approval_id")
        assert appr_id, "approval should have been created"
        approval_engine.resolve(appr_id, "approve", note="test")
        return await gate

    routing = asyncio.run(_drive_approve())
    assert routing.cloud_fallback_approved is True
    assert routing.blocked is False
    assert routing.provider_selected == "openclaw"
    st = TASK_STORE.get(t.id).state_json
    assert st.get("privacy_cloud_fallback_approved") is True


def test_private_cloud_fallback_deny_then_refused(monkeypatch):
    _enable_privacy(monkeypatch, default="normal", fallback="approve")
    _no_local(monkeypatch)
    t = BackendTask(user_prompt="check my calendar for next week")
    TASK_STORE.create(t)
    HUB.register_owner("priv-c2", "dev-user-id", task_id=t.id)

    async def _drive_deny():
        from app.services import approval_engine
        gate = asyncio.create_task(privacy_router.enforce_for_task(
            t.id, "priv-c2", t.user_prompt, mode="default"))
        for _ in range(50):
            await asyncio.sleep(0.01)
            cur = TASK_STORE.get(t.id)
            if cur and cur.status == "waiting_approval":
                break
        appr_id = TASK_STORE.get(t.id).state_json.get("privacy_approval_id")
        approval_engine.resolve(appr_id, "deny", note="test")
        return await gate

    routing = asyncio.run(_drive_deny())
    assert routing.blocked is True
    assert routing.cloud_fallback_approved is False
    assert routing.provider_selected == "none"


# ── (d) secrets never routed to cloud; approval NOT offered ──────────────────

def test_secret_never_cloud_approval_not_offered(monkeypatch):
    # Even with policy=approve, a secret forbids cloud → hard block, no approval.
    _enable_privacy(monkeypatch, default="normal", fallback="approve")
    _no_local(monkeypatch)
    routing = privacy_router.plan_privacy_route(_SECRET_PROMPT, mode="default")
    assert routing.level == PrivacyLevel.HIGHLY_SENSITIVE
    assert routing.decision.forbid_cloud is True
    assert routing.blocked is True
    assert routing.needs_approval is False
    assert routing.cloud_fallback_needed is False
    assert routing.provider_selected == "none"


def test_secret_task_refused_no_approval(monkeypatch):
    _enable_privacy(monkeypatch, default="normal", fallback="approve")
    _no_local(monkeypatch)
    t = BackendTask(user_prompt=_SECRET_PROMPT)
    TASK_STORE.create(t)
    HUB.register_owner("priv-d", "dev-user-id", task_id=t.id)
    asyncio.run(task_engine.run_task(t.id, "priv-d", t.user_prompt, "dev-user-id"))
    done = TASK_STORE.get(t.id)
    assert done.status == "failed"
    assert done.status_reason == "privacy_blocked"
    # no approval was created for this task
    from app.services import approval_engine
    assert approval_engine.for_task(t.id) == []


# ── (e) no raw content in receipt / diagnostics ──────────────────────────────

def test_receipt_carries_tags_only_no_secret(monkeypatch):
    _enable_privacy(monkeypatch, default="normal", fallback="block")
    _no_local(monkeypatch)
    t = BackendTask(user_prompt=_SECRET_PROMPT,
                    metadata_json={"user_id": "dev-user-id"})
    TASK_STORE.create(t)
    HUB.register_owner("priv-e", "dev-user-id", task_id=t.id)
    asyncio.run(task_engine.run_task(t.id, "priv-e", t.user_prompt, "dev-user-id"))

    receipt = build_receipt(t.id)
    assert receipt is not None
    priv = receipt["privacy"]
    assert priv["privacy_level"] == "highly_sensitive"
    assert priv["secrets_detected"] is True
    assert priv["blocked"] is True
    assert isinstance(priv["classification_reason"], list)

    # The receipt's privacy block must NOT contain the prompt text or the secret.
    blob = json.dumps(priv)
    assert "sk-ABCDEFGH" not in blob
    assert "sk-" not in blob
    assert "private API" not in blob


def test_diagnostics_privacy_routing_is_content_free(client, monkeypatch):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert "privacy_routing" in rt
    pr = rt["privacy_routing"]
    assert pr["secrets_exposed"] is False
    assert pr["highly_sensitive_local_only"] is True
    assert "default_level" in pr and "per_mode_defaults" in pr
    assert "cloud_fallback_policy" in pr
    blob = json.dumps(pr).lower()
    assert "sk-" not in blob and "bearer " not in blob


def test_classifier_status_secret_free():
    st = privacy_classifier.status()
    assert st["ok"] is True
    assert st["secrets_exposed"] is False
    blob = json.dumps(st).lower()
    assert "sk-" not in blob


def test_readiness_includes_privacy_routing(client):
    body = client.get("/api/v3/readiness").json()
    keys = {i["key"] for i in body["items"]}
    assert "privacy_routing" in keys
    item = next(i for i in body["items"] if i["key"] == "privacy_routing")
    assert item["category"] == "intelligence"
    assert item["status"] in ("ready", "warn", "blocked")
