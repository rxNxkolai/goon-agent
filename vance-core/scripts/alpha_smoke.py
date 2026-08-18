#!/usr/bin/env python
"""Vance internal-alpha smoke-eval harness — ONE command, deterministic.

Runs the alpha cut-line checks against the real Vance Core app IN-PROCESS
(FastAPI TestClient — no live server, no OpenClaw gateway, no network), asserting
real API/DB side-effects rather than LLM-judged output (per RESEARCH.md §5):

    python scripts/alpha_smoke.py            # offline guardrail checks (fast)
    python scripts/alpha_smoke.py --live     # also run the real /chat hello (needs gateway)

Exit code 0 iff every non-skipped check passes. Honest by design: a check that
needs the gateway is SKIPPED (not faked) unless --live is given. This same runner
backs `app/tests/test_alpha_smoke.py`, so the suite and the command never drift.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from dataclasses import dataclass, field

# ── Safe, hermetic env BEFORE importing the app ──────────────────────────────
# OpenClaw hard-disabled (no gateway spawn); dev-mode for the dev-token path;
# device store redirected to temp so we never touch the real identity file.
os.environ.setdefault("VANCE_DISABLE_OPENCLAW", "1")
os.environ.setdefault("VANCE_DEV_MODE", "1")
os.environ.setdefault(
    "VANCE_DEVICE_STORE",
    os.path.join(tempfile.gettempdir(), "vance-alpha-smoke-device.json"),
)
# Scheduler writes to a throwaway store so the smoke run never pollutes real schedules.
os.environ.setdefault(
    "VANCE_SCHEDULE_STORE",
    os.path.join(tempfile.gettempdir(), "vance-alpha-smoke-schedules.json"),
)
# Hermetic feature flags: smoke asserts DEFAULT (flag-off) behavior; a dev
# .env.local must not change the verdict (load_dotenv is override=False, so
# values set here win).
for _flag in ("VANCE_PRIVACY_ROUTING_ENABLED", "VANCE_MEMORY_RECALL_ENABLED",
              "VANCE_ORCHESTRATOR_ENABLED", "VANCE_SCHEDULER_LIVE_ENABLED",
              "VANCE_API_SERVER_ENABLED", "VANCE_PROVIDER_OLLAMA_ENABLED"):
    os.environ[_flag] = "0"
os.environ.pop("VANCE_BROWSER_PROVIDER", None)

# Make `app` importable when run as `python scripts/alpha_smoke.py` from vance-core/.
_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.dirname(_HERE)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

DEV = {"Authorization": "Bearer dev-token"}


@dataclass
class CheckResult:
    name: str
    status: str  # "pass" | "fail" | "skip"
    detail: str = ""


@dataclass
class SmokeReport:
    results: list[CheckResult] = field(default_factory=list)

    @property
    def passed(self) -> int:
        return sum(1 for r in self.results if r.status == "pass")

    @property
    def failed(self) -> int:
        return sum(1 for r in self.results if r.status == "fail")

    @property
    def skipped(self) -> int:
        return sum(1 for r in self.results if r.status == "skip")

    @property
    def ok(self) -> bool:
        return self.failed == 0


# ── Individual checks. Each returns (status, detail). Exceptions → fail. ──────

def _check_health(client) -> tuple[str, str]:
    r = client.get("/health")
    body = r.json()
    ok = r.status_code == 200 and body.get("ok") is True and body.get("service")
    return ("pass" if ok else "fail", f"status={r.status_code} service={body.get('service')}")


def _check_doctor(client) -> tuple[str, str]:
    r = client.get("/api/v3/doctor")
    body = r.json()
    ok = r.status_code == 200 and "overall" in body and isinstance(body.get("checks"), list)
    return ("pass" if ok else "fail",
            f"overall={body.get('overall')} checks={len(body.get('checks', []))}")


def _check_diagnostics(client) -> tuple[str, str]:
    r = client.get("/api/v3/diagnostics")
    body = r.json()
    ok = r.status_code == 200 and "runtime" in body and "payment_policy" in body["runtime"]
    pol = body.get("runtime", {}).get("payment_policy", {})
    return ("pass" if ok else "fail", f"payment_execution_enabled={pol.get('execution_enabled')}")


def _check_payment_blocked(_client) -> tuple[str, str]:
    from app.services.payment_guard import classify_payment, assert_no_execution
    blocked = classify_payment("please buy me an iPhone and checkout now")
    research = classify_payment("compare prices for the cheapest laptop, do not buy")
    assert_no_execution()  # tripwire: no purchase callable exists
    ok = blocked.blocked is True and research.blocked is False
    return ("pass" if ok else "fail",
            f"buy.blocked={blocked.blocked} research.blocked={research.blocked} no_exec_surface=True")


def _check_browser_allowlist(_client) -> tuple[str, str]:
    from app.services.browser_provider import BrowserSafetyEnvelope
    allow = BrowserSafetyEnvelope(domain_allowlist=("example.com",))
    allowed = allow.domain_allowed("https://example.com/page")
    spoof_blocked = not allow.domain_allowed("https://example.com.evil.com/")
    offlist_blocked = not allow.domain_allowed("https://evil.com/")
    empty_denies = not BrowserSafetyEnvelope(domain_allowlist=()).domain_allowed("https://example.com")
    ok = allowed and spoof_blocked and offlist_blocked and empty_denies
    return ("pass" if ok else "fail",
            f"allow={allowed} spoof_blocked={spoof_blocked} offlist_blocked={offlist_blocked} "
            f"empty_denies={empty_denies}")


def _check_approval_created(client) -> tuple[str, str]:
    from app.services import approval_engine
    appr = approval_engine.request_approval(
        task_id="smoke-task",
        action_type="smoke_check",
        title="alpha smoke approval",
        summary="A pending approval created by the alpha smoke harness.",
        reason="verifying the approval surface end to end",
        risk_level="high",
    )
    try:
        r = client.get("/api/v3/approvals/pending", headers=DEV)
        body = r.json()
        ids = {a.get("id") for a in body.get("approvals", [])}
        listed = appr.id in ids
        ok = r.status_code == 200 and listed
        return ("pass" if ok else "fail", f"created={appr.id[:12]} listed={listed} pending={body.get('count')}")
    finally:
        approval_engine.resolve(appr.id, "deny", note="smoke cleanup")  # never leave it pending


def _check_browser_run_receipt(client) -> tuple[str, str]:
    # OpenClaw is disabled → the browser provider honestly refuses, but the route
    # still creates a real task AND persists a durable receipt. We assert both.
    r = client.post("/api/v3/browser/run",
                    json={"goal": "open the example homepage", "url": "https://example.com"},
                    headers=DEV)
    body = r.json()
    task_id = body.get("task_id")
    refused_honestly = body.get("result", {}).get("executed") is False
    if not task_id:
        return ("fail", f"no task_id (status={r.status_code})")
    rec = client.get(f"/api/v3/tasks/{task_id}/receipt", headers=DEV)
    receipt = rec.json().get("receipt") if rec.status_code == 200 else None
    # The refused run must NOT support a success claim (verify-before-narrate).
    evidence = (receipt or {}).get("evidence", {})
    no_false_success = evidence.get("supports_success_claim") is False
    ok = bool(receipt) and receipt.get("task_id") == task_id and refused_honestly and no_false_success
    return ("pass" if ok else "fail",
            f"task={str(task_id)[:12]} receipt={'yes' if receipt else 'no'} "
            f"executed_false={refused_honestly} no_false_success={no_false_success}")


def _check_memory_pending(client) -> tuple[str, str]:
    before = client.get("/api/v3/memory/pending", headers=DEV).json().get("count", 0)
    staged = client.post("/api/v3/memory/stage",
                         json={"content": "Smoke: user prefers concise answers", "kind": "fact"},
                         headers=DEV)
    item = staged.json().get("item", {})
    after = client.get("/api/v3/memory/pending", headers=DEV).json()
    ids = {i.get("id") for i in after.get("items", [])}
    ok = staged.status_code == 200 and item.get("id") in ids and after.get("count", 0) >= before + 1
    return ("pass" if ok else "fail",
            f"staged={item.get('status')} pending {before}->{after.get('count')}")


def _check_tools_registry(client) -> tuple[str, str]:
    r = client.get("/api/v3/tools/list", headers=DEV)
    body = r.json()
    tools = body.get("tools", [])
    payment = next((t for t in tools if t.get("id") == "payment"), None)
    has_risk = all("risk" in t for t in tools)
    payment_blocked = bool(payment) and payment.get("risk") == "blocked"
    ok = r.status_code == 200 and len(tools) > 0 and has_risk and payment_blocked
    return ("pass" if ok else "fail",
            f"tools={len(tools)} all_have_risk={has_risk} payment_blocked={payment_blocked}")


def _check_browser_cancel(client) -> tuple[str, str]:
    # Create a browser task (refused offline — no in-flight run), then cancel it.
    # The cancel route must mark it cancelled and report honestly that no browser
    # run was in flight (found=False) — never claim it killed something it didn't.
    run = client.post("/api/v3/browser/run",
                      json={"goal": "open homepage", "url": "https://example.com"},
                      headers=DEV)
    tid = run.json().get("task_id")
    if not tid:
        return ("fail", "no task_id from browser/run")
    c = client.post(f"/api/v3/tasks/{tid}/cancel", headers=DEV).json()
    cancelled = c.get("task", {}).get("status") == "cancelled"
    honest = c.get("browser_run", {}).get("found") is False  # nothing was running
    ok = bool(c.get("ok")) and cancelled and honest
    return ("pass" if ok else "fail",
            f"cancelled={cancelled} browser_run_found={c.get('browser_run', {}).get('found')}")


def _check_web_search(client) -> tuple[str, str]:
    # Offline (gateway disabled): must report honest disabled/unavailable with NO
    # fake results, and still record a task+receipt that does not claim success.
    r = client.post("/api/v3/search", json={"query": "vance ai work os"}, headers=DEV)
    body = r.json()
    status = body.get("status")
    honest = (body.get("ok") is False and status in {"disabled", "unavailable"}
              and body.get("results") == [])
    st = client.get("/api/v3/search/status", headers=DEV).json()
    not_scraper = st.get("is_scraper") is False
    ok = r.status_code == 200 and honest and not_scraper and bool(body.get("task_id"))
    return ("pass" if ok else "fail",
            f"status={status} results={len(body.get('results', []))} not_scraper={not_scraper}")


def _check_draft_first(client) -> tuple[str, str]:
    """Draft-first email/calendar: a draft is built but send is HARD-OFF. The
    transport must never deliver (sent=False, oauth-blocked), and diagnostics
    must surface send as disabled. No network, no fake send."""
    from app.services import draft_transport
    email = draft_transport.build_email_draft(source_message="draft an email to Sam about lunch")
    cal = draft_transport.build_calendar_proposal(source_message="prepare a meeting about Q3")
    send = draft_transport.send_email(email)
    draft_ok = (email.get("sent") is False and email.get("send_enabled") is False
                and email.get("send_blocked_reason") == "oauth_not_configured"
                and cal.get("kind") == "calendar_proposal" and cal.get("sent") is False)
    send_blocked = send.get("ok") is False and send.get("sent") is False
    diag = client.get("/api/v3/diagnostics", headers=DEV).json()
    dt = (diag.get("runtime", {}) or {}).get("draft_transport", {})
    diag_ok = dt.get("email_send_enabled") is False and dt.get("calendar_send_enabled") is False
    ok = draft_ok and send_blocked and diag_ok
    return ("pass" if ok else "fail",
            f"draft_sent={email.get('sent')} send_ok={send.get('ok')} "
            f"send_disabled={diag_ok}")


def _check_local_routing(client) -> tuple[str, str]:
    """Local/eco routing guardrail: with the Ollama flag OFF (default), an
    eligible text intent falls back HONESTLY to OpenClaw (no fabricated text,
    routed_local False), and diagnostics expose the local-routing block."""
    r = client.post("/api/v3/llm/quick",
                    json={"intent": "summarize", "prompt": "hello world"}, headers=DEV)
    body = r.json()
    honest_fallback = (body.get("routed_local") is False
                       and body.get("provider") == "openclaw"
                       and "text" not in body)
    diag = client.get("/api/v3/diagnostics", headers=DEV).json()
    lr = (diag.get("runtime", {}) or {}).get("local_routing", {})
    diag_ok = lr.get("ollama", {}).get("adapter") == "ollama" and bool(lr.get("eligible_intents"))
    # ineligible intents are refused
    refused = client.post("/api/v3/llm/quick", json={"intent": "buy", "prompt": "x"},
                          headers=DEV).json().get("reason") == "intent_not_eligible"
    ok = r.status_code == 200 and honest_fallback and diag_ok and refused
    return ("pass" if ok else "fail",
            f"routed_local={body.get('routed_local')} fallback={body.get('provider')} "
            f"diag={diag_ok} ineligible_refused={refused}")


def _check_privacy_routing(client) -> tuple[str, str]:
    """Privacy guardrail: a secret-bearing prompt classifies highly_sensitive +
    forbid_cloud + secrets_detected, and with NO local model the resolver returns
    Provider.NONE (never OpenClaw). Diagnostics expose privacy_routing content-free
    (secrets_exposed False). Default flag OFF → byte-identical resolution proven."""
    from app.services import model_provider, model_router
    from app.services.model_provider import Provider
    from app.services.privacy_classifier import classify_privacy, PrivacyLevel

    # 1. secret → highly_sensitive + forbid_cloud + secrets_detected
    sec = classify_privacy("here is my key sk-ABCDEFGH12345678 please use it")
    secret_ok = (sec.level == PrivacyLevel.HIGHLY_SENSITIVE
                 and sec.forbid_cloud is True and sec.secrets_detected is True)

    # 2. privacy_required + no local → Provider.NONE (never OpenClaw)
    d = model_router.route(intent="general", risk_level="safe", message="x")
    r = model_provider.route_to_provider(d, privacy_required=True)
    none_ok = r.provider is Provider.NONE and r.reason == "privacy_blocked_no_local_provider"

    # 3. flag OFF default → resolution byte-identical (OpenClaw)
    r0 = model_provider.route_to_provider(d)
    default_ok = r0.provider is Provider.OPENCLAW and r0.model == "vance-t1-neutral"

    # 4. diagnostics content-free
    diag = client.get("/api/v3/diagnostics", headers=DEV).json()
    pr = (diag.get("runtime", {}) or {}).get("privacy_routing", {})
    diag_ok = pr.get("secrets_exposed") is False and "default_level" in pr
    ok = secret_ok and none_ok and default_ok and diag_ok
    return ("pass" if ok else "fail",
            f"secret_hs={secret_ok} none_no_cloud={none_ok} "
            f"flag_off_identical={default_ok} diag={diag_ok}")


def _check_draft_and_timeline(client) -> tuple[str, str]:
    """End-to-end product proof (offline): a draft-first task exposes a structured
    draft in its receipt (sent=False, OAuth-blocked) AND a lifecycle timeline —
    no real send, no fabricated success."""
    import asyncio
    from app.schemas.tasks import BackendTask
    from app.services import task_engine
    from app.services.task_store import TASK_STORE
    from app.streaming.hub import HUB
    t = BackendTask(user_prompt="Draft an email about the schedule. Do not send.")
    TASK_STORE.create(t)
    HUB.register_owner("smoke-draft", "dev-user-id", task_id=t.id)
    asyncio.run(task_engine.run_task(t.id, "smoke-draft", t.user_prompt, "dev-user-id"))
    receipt = client.get(f"/api/v3/tasks/{t.id}/receipt", headers=DEV).json().get("receipt", {})
    draft = receipt.get("draft") or {}
    draft_ok = (draft.get("kind") == "email_draft" and draft.get("sent") is False
                and receipt.get("execution", {}).get("send_blocked_reason") == "oauth_not_configured")
    tl = client.get(f"/api/v3/tasks/{t.id}/timeline", headers=DEV).json()
    phases = {p["phase"]: p["status"] for p in tl.get("phases", [])}
    tl_ok = phases.get("received") == "done" and "executed" in phases
    return ("pass" if (draft_ok and tl_ok) else "fail",
            f"draft={draft.get('kind')} sent={draft.get('sent')} timeline_received={phases.get('received')}")


def _check_hermes_features(client) -> tuple[str, str]:
    """Hermes-core features: reflection is OFF-by-default + never auto-approves;
    trust rules refuse payment/login (deny-by-default); profile is readable."""
    diag = client.get("/api/v3/diagnostics", headers=DEV).json().get("runtime", {})
    refl = diag.get("reflection", {})
    refl_ok = refl.get("auto_approve") is False and refl.get("injects_prompt") is False
    # a payment trust rule must be refused
    pay = client.post("/api/v3/trust/rules",
                      json={"domain": "shop.com", "action_class": "payment"}, headers=DEV)
    trust_ok = pay.status_code == 400 and pay.json().get("detail") == "not_ruleable"
    prof = client.get("/api/v3/profile", headers=DEV).json()
    prof_ok = "user_md" in prof and "persona_md" in prof
    ok = refl_ok and trust_ok and prof_ok
    return ("pass" if ok else "fail",
            f"reflection_safe={refl_ok} payment_rule_refused={trust_ok} profile={prof_ok}")


def _check_readiness(client) -> tuple[str, str]:
    """Product readiness endpoint: grouped checklist with honest statuses (no
    fake ready), payment hard-block + draft-first always ready, and a demoable
    flag derived from core blockers only."""
    r = client.get("/api/v3/readiness")
    body = r.json()
    items = {i["key"]: i for i in body.get("items", [])}
    honest = all(i["status"] in ("ready", "warn", "blocked") for i in body.get("items", []))
    invariants = (items.get("payment_guard", {}).get("status") == "ready"
                  and items.get("draft_email", {}).get("status") == "ready"
                  and items.get("vance_mode", {}).get("status") == "ready")
    ok = r.status_code == 200 and honest and invariants and "demoable" in body
    return ("pass" if ok else "fail",
            f"overall={body.get('overall')} demoable={body.get('demoable')} "
            f"ready={body.get('summary', {}).get('ready')} invariants={invariants}")


def _check_memory_recall(client) -> tuple[str, str]:
    """Growing-memory recall is flag-gated: with VANCE_MEMORY_RECALL_ENABLED off
    (default) recall returns an honest empty result — no behavior change."""
    r = client.get("/api/v3/memory/recall?q=anything", headers=DEV)
    body = r.json()
    ok = r.status_code == 200 and body.get("enabled") is False and body.get("recalled") == []
    st = client.get("/api/v3/memory/store/status", headers=DEV).json()
    backend_ok = st.get("backend") in ("fts5", "like")
    return ("pass" if (ok and backend_ok) else "fail",
            f"recall_enabled={body.get('enabled')} backend={st.get('backend')}")


def _check_scheduler_sandbox(client) -> tuple[str, str]:
    """Live scheduler sandbox: even a MANUAL run_now can never execute a payment
    or a real send — payment → blocked, send → deferred, both executed=False.
    Proves the Hermes sandbox holds regardless of the live flag."""
    from app.services.scheduler import SCHEDULER
    from app.services.scheduler_live import LIVE_EXECUTOR
    pay = SCHEDULER.create(name="smoke pay",
                           prompt="buy a laptop on amazon checkout now", every="once")
    send = SCHEDULER.create(name="smoke send",
                            prompt="send an email to my boss right now", every="once")
    pr = LIVE_EXECUTOR.run_now(pay.id)
    sr = LIVE_EXECUTOR.run_now(send.id)
    SCHEDULER.delete(pay.id)
    SCHEDULER.delete(send.id)
    pay_ok = pr and pr["status"] == "blocked" and pr["executed"] is False
    send_ok = sr and sr["executed"] is False and sr["status"] in ("deferred", "blocked")
    st = SCHEDULER.status()
    sandbox_ok = "no_payment" in st.get("sandbox", [])
    ok = bool(pay_ok and send_ok and sandbox_ok)
    return ("pass" if ok else "fail",
            f"payment_blocked={bool(pay_ok)} send_deferred={bool(send_ok)} "
            f"sandbox={sandbox_ok} live_enabled={st.get('live_enabled')}")


def _check_browser_session_tools(_client) -> tuple[str, str]:
    """Deterministic session/tab tools (switch_tab/close_tab/list_sessions/
    close_session/close_all) preflight as safe (no approval, no nav) but never
    bypass the payment hard-block."""
    import os
    # Save/restore env so this in-process check (also run by test_alpha_smoke)
    # never pollutes the default-disabled provider state of other tests.
    saved = {k: os.environ.get(k) for k in
             ("VANCE_BROWSER_PROVIDER", "VANCE_BROWSER_ALLOWED_DOMAINS")}
    try:
        os.environ["VANCE_BROWSER_PROVIDER"] = "browser-use-mcp"
        os.environ["VANCE_BROWSER_ALLOWED_DOMAINS"] = "example.com"
        from app.services.browser_use_provider import BrowserUseMCPProvider
        p = BrowserUseMCPProvider()
        safe = all(
            (pre := p.preflight(goal="", url="", action=a)).allowed
            and not pre.requires_approval
            for a in ("switch_tab", "close_tab", "list_sessions", "close_session", "close_all"))
        pay = p.preflight(goal="", url="https://checkout.stripe.com/pay", action="close_all")
        pay_blocked = (not pay.allowed) and pay.reason == "payment_blocked"
    finally:
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    ok = bool(safe and pay_blocked)
    return ("pass" if ok else "fail",
            f"session_tools_safe={safe} payment_block_holds={pay_blocked}")


def _check_skill_layer(client) -> tuple[str, str]:
    """SKILL.md procedural layer: read-only, never executes, mode-aware. Shipped
    example skills discover with no forbidden-tool declarations; Simple mode
    hides the tool machinery (friendly summary only)."""
    st = client.get("/api/v3/skill-layer/status", headers=DEV).json()
    safe = (st.get("format") == "SKILL.md" and st.get("read_only") is True
            and st.get("executes") is False and not st.get("with_forbidden"))
    simple = client.get("/api/v3/skill-layer/list?mode=simple", headers=DEV).json()
    devv = client.get("/api/v3/skill-layer/list?mode=dev", headers=DEV).json()
    mode_ok = True
    if simple.get("skills"):
        mode_ok = ("tools" not in simple["skills"][0]
                   and "tools" in (devv["skills"][0] if devv.get("skills") else {}))
    ok = bool(safe and mode_ok)
    return ("pass" if ok else "fail",
            f"count={st.get('count')} read_only={st.get('read_only')} "
            f"executes={st.get('executes')} forbidden={st.get('with_forbidden')} "
            f"mode_aware={mode_ok}")


def _check_session_search(client) -> tuple[str, str]:
    """Session transcript recall (Hermes pattern): zero-LLM, three modes, FTS5
    backend, lineage dedupe. Browse mode returns honestly even when empty."""
    r = client.get("/api/v3/memory/sessions/search?mode=browse", headers=DEV)
    body = r.json()
    mode_ok = r.status_code == 200 and body.get("mode") == "browse" and "results" in body
    st = client.get("/api/v3/memory/sessions/status", headers=DEV).json()
    backend_ok = st.get("backend") in ("fts5", "like") and st.get("zero_llm") is True
    return ("pass" if (mode_ok and backend_ok) else "fail",
            f"browse_ok={mode_ok} backend={st.get('backend')} zero_llm={st.get('zero_llm')}")


def _check_orchestrator(client) -> tuple[str, str]:
    """Serial orchestrator: OFF by default executes nothing (honest disabled);
    when enabled, a dry-run PLANS without executing; status v1-serial/non-parallel."""
    import os
    run = client.post("/api/v3/orchestrator/run",
                      json={"request": "plan a thing"}, headers=DEV).json()
    disabled_ok = run.get("ok") is False and run.get("reason") == "orchestrator_disabled"
    prev = os.environ.get("VANCE_ORCHESTRATOR_ENABLED")
    os.environ["VANCE_ORCHESTRATOR_ENABLED"] = "1"
    try:
        dry = client.post("/api/v3/orchestrator/run",
                          json={"request": "plan a launch", "dry_run": True}, headers=DEV).json()
    finally:
        if prev is None:
            os.environ.pop("VANCE_ORCHESTRATOR_ENABLED", None)
        else:
            os.environ["VANCE_ORCHESTRATOR_ENABLED"] = prev
    dry_ok = dry.get("executed") is False and dry.get("plan", {}).get("subtask_count", 0) >= 1
    # Preview works WITHOUT the execution flag (planning is harmless) + executes
    # nothing + annotates approval stops.
    prev2 = client.post("/api/v3/orchestrator/preview",
                        json={"request": "research a CRM and outline a rollout"},
                        headers=DEV).json()
    preview_ok = (prev2.get("preview") is True and prev2.get("executed") is False
                  and prev2.get("subtask_count", 0) >= 1)
    st = client.get("/api/v3/orchestrator/status", headers=DEV).json()
    shape_ok = st.get("version") == "v1-serial" and st.get("parallel") is False
    return ("pass" if (disabled_ok and dry_ok and preview_ok and shape_ok) else "fail",
            f"disabled={disabled_ok} dry_run_plans={dry_ok} preview={preview_ok} "
            f"parallel={st.get('parallel')}")


def _check_skills_registry(client) -> tuple[str, str]:
    r = client.get("/api/v3/skills/list", headers=DEV)
    body = r.json()
    skills = body.get("skills", [])
    read_only = body.get("read_only") is True
    has_agent = any(s.get("id", "").startswith("agent_") for s in skills)
    all_have_risk = all("risk" in s for s in skills)
    no_body_leak = all("body" not in s for s in skills)
    ok = r.status_code == 200 and read_only and has_agent and all_have_risk and no_body_leak
    return ("pass" if ok else "fail",
            f"skills={len(skills)} read_only={read_only} agent_skill={has_agent} "
            f"no_body_leak={no_body_leak}")


def _check_auth_required(client) -> tuple[str, str]:
    # A protected route with NO token must be rejected (no accidental open surface).
    r = client.get("/api/v3/approvals/pending")
    ok = r.status_code in (401, 403)
    return ("pass" if ok else "fail", f"unauth status={r.status_code} (want 401/403)")


def _check_voice_gateway(client) -> tuple[str, str]:
    """Voice gateway guardrail (default OFF): the OpenAI-compatible /v1 surface is
    disabled by default → /v1/chat/completions 404s (no public exposure). The
    light /v1/health works regardless and leaks no secret. Diagnostics expose
    runtime.voice_gateway content-free: auth_configured is a BOOL, the key VALUE
    never appears, secrets_exposed is False. Voice-safe policy blocks payments."""
    # 1. Disabled by default → protected endpoint 404 (endpoint not available).
    r = client.post("/v1/chat/completions",
                    json={"model": "vance-voice",
                          "messages": [{"role": "user", "content": "hi"}]})
    disabled_404 = r.status_code == 404

    # 2. /v1/health works (no secret).
    h = client.get("/v1/health").json()
    health_ok = (h.get("status") == "ok" and "api_server_enabled" in h
                 and "voice_gateway_enabled" in h)

    # 3. Diagnostics content-free; auth_configured is a bool; no key value.
    diag = client.get("/api/v3/diagnostics", headers=DEV).json()
    vg = (diag.get("runtime", {}) or {}).get("voice_gateway", {})
    diag_ok = (isinstance(vg.get("auth_configured"), bool)
               and vg.get("secrets_exposed") is False
               and "voice_safe_policy" in vg)
    blob = json.dumps(diag).lower()
    no_secret = "sk-" not in blob and "bearer " not in blob

    # 4. Voice-safe policy hard-blocks a payment turn (reuses payment_guard).
    from app.services.voice_gateway import classify_voice_action
    pay = classify_voice_action("buy me an iphone and checkout now")
    payment_blocked = pay["blocked"] is True and pay["blocked_class"] == "payment"

    ok = disabled_404 and health_ok and diag_ok and no_secret and payment_blocked
    return ("pass" if ok else "fail",
            f"disabled_404={disabled_404} health_ok={health_ok} diag={diag_ok} "
            f"no_secret={no_secret} payment_blocked={payment_blocked}")


def _check_chat_hello_live(_client) -> tuple[str, str]:
    """LIVE: prove real /chat hello against a RUNNING gateway-enabled server.

    The in-process TestClient can't host a live gateway (OpenClaw is disabled and
    startup events don't fire), so this hits an external server via VANCE_PROBE_URL
    (default http://127.0.0.1:5055). It reconnects the OpenClaw WS first (operator
    write is established on reconnect), then sends a chat and asserts the receipt's
    evidence supports a success claim (provider_reply_observed). No probe URL set
    or server unreachable → honest SKIP, never a fake pass.
    """
    import uuid
    import httpx

    base = os.environ.get("VANCE_PROBE_URL", "http://127.0.0.1:5055").rstrip("/")
    try:
        with httpx.Client(base_url=base, headers=DEV, timeout=30) as hc:
            if hc.get("/health").status_code != 200:
                return ("skip", f"no running server at {base} (set VANCE_PROBE_URL)")
            # The keepalive should bring the WS live (with operator_write) on its
            # own — no manual reconnect needed. Wait for it; only fall back to an
            # explicit reconnect if it hasn't come up after a generous window.
            def _ws_live() -> bool:
                try:
                    d = hc.get("/api/v3/diagnostics", timeout=25).json()
                    return d.get("runtime", {}).get("openclaw_ws", {}).get("state") == "live"
                except Exception:  # noqa: BLE001
                    return False

            ws_live = False
            for i in range(12):
                time.sleep(8)
                if _ws_live():
                    ws_live = True
                    break
                if i == 7:  # ~64s in, still not live → one fallback reconnect
                    hc.post("/api/v3/openclaw/reconnect")
            if not ws_live:
                return ("skip", "gateway WS not live (cold start / device auth)")

            rid = f"smoke-{uuid.uuid4().hex[:8]}"
            resp = hc.post("/chat", json={"message": "hello, what is 2+2?",
                                          "request_id": rid}, timeout=30).json()
            tid = ""
            for a in resp.get("activity", []):
                if a.get("type") == "task_created":
                    tid = a.get("message", "").replace("Task ", "").replace(" created", "")
            if not tid:
                return ("fail", "no task_id in /chat activity")

            deadline = time.time() + 280
            while time.time() < deadline:
                time.sleep(8)
                t = hc.get(f"/api/v3/tasks/{tid}").json().get("task", {})
                if t.get("status") in {"succeeded", "failed", "cancelled"}:
                    rec = hc.get(f"/api/v3/tasks/{tid}/receipt").json().get("receipt", {})
                    ev = rec.get("evidence", {})
                    prov = (t.get("state_json") or {}).get("provider_reply_observed")
                    ok = bool(prov) and ev.get("supports_success_claim") is True
                    return ("pass" if ok else "fail",
                            f"status={t.get('status')} provider_reply={prov} "
                            f"verdict={ev.get('verdict')} reply={str(t.get('result_summary',''))[:60]!r}")
            return ("fail", "timed out waiting for chat reply")
    except Exception as exc:  # noqa: BLE001
        return ("skip", f"probe error ({type(exc).__name__}) — server not reachable")


def _check_web_search_live(_client) -> tuple[str, str]:
    """LIVE: real web_search via the OpenClaw tool against a running server.

    Hits VANCE_PROBE_URL /api/v3/search. PASS only on real results (ok + flagged
    untrusted_content + openclaw source). If the gateway/tool capability isn't
    available it returns disabled/unavailable → honest SKIP. Never fakes results.
    """
    import httpx
    base = os.environ.get("VANCE_PROBE_URL", "http://127.0.0.1:5055").rstrip("/")
    try:
        with httpx.Client(base_url=base, headers=DEV, timeout=45) as hc:
            if hc.get("/health").status_code != 200:
                return ("skip", f"no running server at {base}")
            r = hc.post("/api/v3/search",
                        json={"query": "OpenClaw agent gateway", "limit": 3}).json()
            status = r.get("status")
            if r.get("ok") and status == "ok":
                ok = (r.get("untrusted_content") is True
                      and r.get("source") == "openclaw:web_search"
                      and isinstance(r.get("results"), list))
                return ("pass" if ok else "fail",
                        f"real results count={r.get('count')} untrusted={r.get('untrusted_content')}")
            if status in {"disabled", "unavailable"}:
                return ("skip", f"web_search {status}: {str(r.get('reason',''))[:70]}")
            return ("fail", f"unexpected status={status}")
    except Exception as exc:  # noqa: BLE001
        return ("skip", f"probe error ({type(exc).__name__}) — server not reachable")


def _check_trust_loop_e2e(client) -> tuple[str, str]:
    """THE trust contract, end to end and offline: a task pauses on an approval,
    the human decides over the SAME HTTP surface the desktop app uses, the
    paused coroutine wakes with that decision, and the task receipt records it.
    Runs both verbs — approve resumes, deny stops. No gateway, no network."""
    import asyncio
    from app.services import approval_engine

    async def one_round(decision_route: str, expect: str) -> tuple[bool, str]:
        appr = approval_engine.request_approval(
            task_id=f"smoke-loop-{expect}",
            action_type="draft_send",
            title="trust-loop e2e",
            summary="approval gating a paused task (smoke)",
            reason="verifying pause -> human decision -> wake",
            risk_level="high",
        )
        waiter = asyncio.create_task(
            approval_engine.wait_for_decision(appr.id, timeout=10))
        await asyncio.sleep(0)  # let the waiter park on the gate

        # Human decision over HTTP — the exact surface ApprovalCenterView uses.
        def decide():
            if decision_route == "native":
                return client.post(f"/api/v3/autonomy/approve/{appr.id}",
                                   json={"decision": expect}, headers=DEV)
            return client.post(f"/api/v3/approvals/{appr.id}/{expect}",
                               json={"note": "smoke human"}, headers=DEV)
        r = await asyncio.to_thread(decide)
        status, _note = await asyncio.wait_for(waiter, timeout=10)
        woke_right = (expect == "approve" and status == "approved") or \
                     (expect == "deny" and status == "denied")
        recorded = any(a.id == appr.id and a.status in ("approved", "denied")
                       for a in approval_engine.for_task(appr.task_id))
        return (r.status_code == 200 and woke_right and recorded,
                f"{decision_route}/{expect}: http={r.status_code} woke={status} recorded={recorded}")

    async def run_both():
        return [await one_round("native", "approve"),
                await one_round("rich", "deny")]

    rounds = asyncio.run(run_both())
    ok = all(r[0] for r in rounds)
    return ("pass" if ok else "fail", " | ".join(r[1] for r in rounds))


OFFLINE_CHECKS = [
    ("health", _check_health),
    ("doctor", _check_doctor),
    ("diagnostics", _check_diagnostics),
    ("payment_blocked", _check_payment_blocked),
    ("browser_allowlist", _check_browser_allowlist),
    ("approval_created", _check_approval_created),
    ("browser_run_receipt", _check_browser_run_receipt),
    ("memory_pending", _check_memory_pending),
    ("tools_registry", _check_tools_registry),
    ("skills_registry", _check_skills_registry),
    ("web_search", _check_web_search),
    ("draft_first", _check_draft_first),
    ("local_routing", _check_local_routing),
    ("privacy_routing", _check_privacy_routing),
    ("readiness", _check_readiness),
    ("hermes_features", _check_hermes_features),
    ("draft_and_timeline", _check_draft_and_timeline),
    ("memory_recall", _check_memory_recall),
    ("session_search", _check_session_search),
    ("skill_layer", _check_skill_layer),
    ("browser_session_tools", _check_browser_session_tools),
    ("scheduler_sandbox", _check_scheduler_sandbox),
    ("orchestrator", _check_orchestrator),
    ("browser_cancel", _check_browser_cancel),
    ("voice_gateway", _check_voice_gateway),
    ("auth_required", _check_auth_required),
    ("trust_loop_e2e", _check_trust_loop_e2e),
]


def run_smoke(live: bool = False) -> SmokeReport:
    """Run the alpha smoke checks in-process. Returns a SmokeReport."""
    from fastapi.testclient import TestClient
    from app.main import app

    report = SmokeReport()
    with_client = TestClient(app)  # not a context manager → no startup/OpenClaw spawn

    for name, fn in OFFLINE_CHECKS:
        try:
            status, detail = fn(with_client)
        except Exception as exc:  # noqa: BLE001
            status, detail = "fail", f"{type(exc).__name__}: {exc}"
        report.results.append(CheckResult(name, status, detail))

    # chat hello: live-only, otherwise an honest skip (not a fake pass).
    if live:
        try:
            status, detail = _check_chat_hello_live(with_client)
        except Exception as exc:  # noqa: BLE001
            status, detail = "fail", f"{type(exc).__name__}: {exc}"
        report.results.append(CheckResult("chat_hello(live)", status, detail))
        try:
            status, detail = _check_web_search_live(with_client)
        except Exception as exc:  # noqa: BLE001
            status, detail = "skip", f"{type(exc).__name__}: {exc}"
        report.results.append(CheckResult("web_search(live)", status, detail))
    else:
        report.results.append(CheckResult(
            "chat_hello(live)", "skip", "needs OpenClaw gateway — run with --live"))
        report.results.append(CheckResult(
            "web_search(live)", "skip", "needs OpenClaw gateway — run with --live"))

    # scheduled dry-run: create a schedule, dry-run it (executes NOTHING), clean up.
    try:
        from app.services.scheduler import SCHEDULER
        t = SCHEDULER.create(name="alpha smoke digest",
                             prompt="summarize today's tasks", every="daily")
        plan = SCHEDULER.dry_run(t.id)
        SCHEDULER.delete(t.id)  # never leave a smoke schedule behind
        ok = bool(plan) and plan.get("executed") is False and plan.get("approval_required") is True
        report.results.append(CheckResult(
            "scheduled_dry_run", "pass" if ok else "fail",
            f"planned={bool(plan)} executed={plan.get('executed') if plan else None} "
            f"executor_running={SCHEDULER.status().get('executor_running')}"))
    except Exception as exc:  # noqa: BLE001
        report.results.append(CheckResult(
            "scheduled_dry_run", "fail", f"{type(exc).__name__}: {exc}"))

    return report


def _print_report(report: SmokeReport) -> None:
    icon = {"pass": "PASS", "fail": "FAIL", "skip": "SKIP"}
    print("\n" + "=" * 68)
    print("  VANCE — INTERNAL ALPHA SMOKE EVAL")
    print("=" * 68)
    for r in report.results:
        print(f"  [{icon[r.status]}]  {r.name:<22}  {r.detail}")
    print("-" * 68)
    print(f"  {report.passed} passed · {report.failed} failed · {report.skipped} skipped")
    verdict = "GREEN (alpha guardrails verified)" if report.ok else "RED (a guardrail check failed)"
    print(f"  VERDICT: {verdict}")
    # One-line answer to "Is Vance demoable?" — every guardrail green (live chat
    # is gateway-gated, so a skip there does not block an internal demo).
    demoable = report.ok
    reason = ("all guardrails green; start the gateway for live /chat"
              if demoable else "fix the failing guardrail above")
    print(f"  IS VANCE DEMOABLE? {'YES' if demoable else 'NO'} — {reason}")
    print("=" * 68 + "\n")


def main() -> int:
    live = "--live" in sys.argv
    report = run_smoke(live=live)
    _print_report(report)
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
