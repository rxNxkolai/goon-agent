"""Task engine — honest outcomes only (no fake success).

native_desktop is monkeypatched here so the unit suite never spawns real
Notepad windows; the REAL desktop action is integration-verified live
(curl + Get-Process), not faked in tests.
"""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import native_desktop, task_engine
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB


@pytest.mark.asyncio
async def test_notepad_write_succeeds_when_native_ok(monkeypatch):
    # Native desktop is a DEV-ONLY diagnostic now — only reachable with
    # the explicit flag. Product routing is the OpenClaw session path.
    monkeypatch.setenv("VANCE_DEV_NATIVE_TOOLS", "1")
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(native_desktop, "notepad_running", lambda: True)

    captured = {}

    def fake_open(text):
        captured["text"] = text
        # Simulate the real temp-file behavior the verifier reads back.
        import tempfile, time
        from pathlib import Path
        p = Path(tempfile.gettempdir()) / f"vance-test-{time.time()}.txt"
        p.write_text(text or "", encoding="utf-8")
        return native_desktop.DesktopResult(True, "notepad opened with plan text",
                                            pid=4242, file=str(p))

    monkeypatch.setattr(native_desktop, "open_notepad_with_text", fake_open)

    t = BackendTask(user_prompt="Open Notepad and write a short plan for my day.")
    TASK_STORE.create(t)
    rid = "rid-np-1"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid,
                               "Open Notepad and write a short plan for my day.",
                               "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"
    assert final.status_reason == "completed"
    assert "Plan for today" in (captured["text"] or "")
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert kinds.count("tool_started") == 2  # open_notepad + type_text
    assert "tool_completed" in kinds
    assert "task_completed" in kinds
    tools = [e.payload.get("tool_name") for e in HUB.buffered(rid)
             if e.kind in {"tool_started", "tool_completed"}]
    assert "open_notepad" in tools and "type_text" in tools
    assert "exec" not in tools  # never the raw OpenClaw exec tool


@pytest.mark.asyncio
async def test_notepad_fails_honestly_when_native_fails(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_NATIVE_TOOLS", "1")  # dev-only native path
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(native_desktop, "notepad_running", lambda: False)
    monkeypatch.setattr(native_desktop, "open_notepad_with_text",
                        lambda text: native_desktop.DesktopResult(False, "launch denied"))

    t = BackendTask(user_prompt="open notepad")
    TASK_STORE.create(t)
    rid = "rid-np-2"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "open notepad", "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "failed"
    assert final.status_reason == "tool_error"
    assert final.result_summary == ""  # never claims success
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "task_failed" in kinds
    assert "task_completed" not in kinds


@pytest.mark.asyncio
async def test_allowlisted_app_opens_via_native(monkeypatch):
    """An allowlisted app ('open calculator') launches via the guarded native
    open_app path and succeeds. open_app is faked so the unit suite never
    spawns a real app, but the route + honest-success contract is exercised."""
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(
        native_desktop, "open_app",
        lambda spec: native_desktop.DesktopResult(True, f"{spec.label} opened", pid=1234))
    t = BackendTask(user_prompt="open calculator")
    TASK_STORE.create(t)
    rid = "rid-app"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "open calculator", "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"
    assert final.status_reason == "completed"
    assert "Calculator" in (final.result_summary or "")


@pytest.mark.asyncio
async def test_allowlisted_app_fails_honestly_when_launch_unverified(monkeypatch):
    """If the app does not actually appear (open_app returns ok=False), the
    task FAILS honestly — never a fake success."""
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(
        native_desktop, "open_app",
        lambda spec: native_desktop.DesktopResult(False, "process not observed"))
    t = BackendTask(user_prompt="open spotify")
    TASK_STORE.create(t)
    rid = "rid-app-fail"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "open spotify", "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "failed"
    assert final.status_reason == "tool_error"


@pytest.mark.asyncio
async def test_nonallowlisted_app_routes_to_openclaw_not_native(monkeypatch):
    """An app NOT on the native allowlist ('open photoshop') routes to the
    OpenClaw session path. With OpenClaw unavailable it fails HONESTLY —
    never silently native."""
    t = BackendTask(user_prompt="open photoshop")
    TASK_STORE.create(t)
    rid = "rid-other"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "open photoshop", "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "failed"
    assert final.status_reason == "openclaw_unavailable"
    assert final.state_json.get("native_fallback_used") is None  # not used
    assert "Native fallback is dev-only" in final.error_message


@pytest.mark.asyncio
async def test_draft_email_request_returns_local_text_not_send(monkeypatch):
    """BUG 1: 'Draft a short, friendly email to my landlord ... and give me a
    3-item checklist' is a COMPOSE request. It must return real drafted text
    (the local model answers the full message) with NO approval gate and NO
    'transport not implemented' dead-end."""
    from app.services.providers import ollama_provider

    monkeypatch.setattr(task_engine, "_ollama_available", lambda: True)
    drafted = ("Hi Sam,\n\nThanks so much for being a great landlord. ...\n\n"
               "Checklist:\n1. Confirm the date\n2. Pack essentials\n3. Hand "
               "over keys")

    def fake_complete(request):
        return {"ok": True, "text": drafted, "model": "qwen2.5:7b"}

    monkeypatch.setattr(ollama_provider.OLLAMA_PROVIDER, "complete", fake_complete)

    prompt = ("Draft a short, friendly email to my landlord about moving out "
              "and give me a 3-item checklist.")
    t = BackendTask(user_prompt=prompt)
    TASK_STORE.create(t)
    rid = "rid-compose-1"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, prompt, "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"            # real text, honest success
    assert final.status_reason == "completed"
    assert final.result_summary == drafted        # the actual draft + checklist
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "approval_required" not in kinds        # NO approval gate
    assert "task_completed" in kinds
    # No dead-end / dev-jargon copy anywhere user-facing.
    assert "transport" not in (final.error_message or "").lower()
    assert "Phase" not in (final.error_message or "")


@pytest.mark.asyncio
async def test_general_intent_is_plan_only():
    t = BackendTask(user_prompt="research the market and write me a strategy")
    TASK_STORE.create(t)
    rid = "rid-gen"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid,
                               "research the market and write me a strategy",
                               "dev-user-id")
    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"
    assert final.status_reason == "plan_only"


@pytest.mark.asyncio
async def test_open_app_with_trailing_action_opens_native_and_notes_remainder(monkeypatch):
    """'open my spotify, and play drake' opens Spotify natively (a deterministic
    win) and HONESTLY notes the leftover action instead of doing nothing."""
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(
        native_desktop, "open_app",
        lambda spec: native_desktop.DesktopResult(True, f"{spec.label} opened", pid=99))
    t = BackendTask(user_prompt="open my spotify, and play drake")
    TASK_STORE.create(t)
    rid = "rid-spotify-compound"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "open my spotify, and play drake", "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"
    assert final.status_reason == "completed"
    s = (final.result_summary or "").lower()
    assert "opened spotify" in s          # the deterministic part actually happened
    assert "play drake" in s              # leftover action acknowledged, not dropped


@pytest.mark.asyncio
@pytest.mark.parametrize("greeting", ["hi", "yooo", "hey!", "what's up", "thanks"])
async def test_greeting_is_conversational_not_a_task(monkeypatch, greeting):
    """Greetings + small-talk get a quick chat reply, never the agent loop / plan_only."""
    monkeypatch.setattr(task_engine, "_ollama_available", lambda: False)  # canned path
    t = BackendTask(user_prompt=greeting)
    TASK_STORE.create(t)
    rid = f"rid-greet-{abs(hash(greeting)) % 9999}"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, greeting, "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"
    assert final.status_reason == "chat"          # not plan_only, not openclaw
    assert (final.result_summary or "").strip()   # a real, non-empty reply
    modes = [e.payload.get("metadata", {}).get("mode") for e in HUB.buffered(rid)]
    assert "chat" in modes
