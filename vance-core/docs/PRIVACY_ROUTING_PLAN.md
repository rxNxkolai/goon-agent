# Privacy-Aware Local Model Routing — Integration Plan

**Status:** design / READ-ONLY investigation (no code changed)
**Target:** `vance-core` (FastAPI + SQLite, Python 3.11)
**Author:** backend architecture pass, 2026-06-03
**Tests baseline:** `cd vance-core && VANCE_DISABLE_OPENCLAW=1 VANCE_DEV_MODE=1 python -m pytest app/tests/ -q` (~531 green)

---

## 0. Design goals & invariants

1. **Local-only is enforced, not advisory.** For `highly_sensitive` work the resolver must *refuse* cloud (OpenClaw / any DIRECT_API) entirely — there is no policy or mode that bypasses it. This mirrors the existing `payment_guard` hard-block ethos (`payment_guard.py:1-15`).
2. **Byte-identical default.** A normal task with the privacy feature flag OFF (or classified `normal`) must resolve exactly as today — OpenClaw, same tier/model/cost. Proven the same way the existing Ollama slice proves it (`test_model_provider.py:32-43`, `test_local_text.py:56-63`).
3. **Conservative + explainable classifier.** Returns a `PrivacyLevel` **plus `reasons: list[str]`** (never a bare keyword). On any uncertainty it errs *toward more privacy* (higher sensitivity), the same honest-default posture used by `ollama_provider.supports_tools` (`ollama_provider.py:97-114`).
4. **No raw content anywhere.** Receipts and diagnostics carry booleans/enums/reason-tags ONLY — never the user's prompt. Matches `local_text` ledger ("names and counts only, never the prompt content", `local_text.py:9-11`) and `runtime.record_error` truncation (`runtime.py:37-40`).
5. **Reuse, don't duplicate.** Reuse `payment_guard`/`risk_engine` keyword infra for secret detection, `approval_engine` for cloud-fallback approval, `route_to_provider` for the actual resolution, `secret_redactor` for the leak guarantee.

---

## 1. End-to-end provider resolution today (where the gate sits)

### (a) `/chat` → task_engine
- Entry: `routes/chat.py:31-50` `chat()` → `spawn_task(...)` → `task_engine.run_task` → `_run` (`task_engine.py:122-357`).
- Classification today (`task_engine.py:207-234`): `pay = classify_payment(message)` then `risk = classify_risk(message, ...)`, then an `intent` is derived.
- Tier/provider decision (`task_engine.py:242-244`):
  ```python
  rd = model_router.route(intent=intent, risk_level=risk.level,
                          message=message, context_chars=len(message),
                          allow_escalation=budget.allow_escalation)
  ```
  `model_router.route` internally calls `route_to_provider(decision, mode=mode)` with **`local_eligible=False`** (`model_router.py:82-84`), so `/chat` always resolves to OpenClaw.
- Actual model work happens in `_openclaw_general_flow` / `_openclaw_loop` (`task_engine.py:512-672`) → cloud (OpenClaw gateway).
- **Privacy gate location:** in `_run`, immediately AFTER `pay`/`risk` classification and BEFORE the budget/route block — i.e. **insert between `task_engine.py:219` (`plan_ready` emit) and `:222` (`if pay.blocked`)**, or more precisely right after `risk = classify_risk(...)` at `:209`. The gate decides `privacy_decision` and, for `highly_sensitive`, must prevent the OpenClaw flows from being reached (route to a local-only flow or a hard-refuse, analogous to the `pay.blocked` branch at `:260-277`).

### (b) `/llm/quick` → local_text
- Entry: `routes/llm.py:26-37` → `local_text.run_quick_text(intent, prompt, mode=, system=)` (`local_text.py:46-94`).
- Signature:
  ```python
  def run_quick_text(intent: str, prompt: str, *, mode: str | None = None,
                     system: str | None = None) -> dict[str, Any]
  ```
- Resolution (`local_text.py:62-63`):
  ```python
  decision = model_router.route(intent=intent, risk_level="safe", message=prompt)
  resolution = route_to_provider(decision, mode=mode, local_eligible=True)  # <-- local path
  ```
  Ollama is chosen only when available; otherwise honest OpenClaw fallback (`local_text.py:66-94`).
- **Privacy gate location:** inside `run_quick_text` after eligibility check (`:54-60`) and before resolution (`:62`). For `highly_sensitive` + Ollama-unavailable, this path must **refuse** rather than emit the OpenClaw fallback marker (`_fallback`, `:97-105`).

### `route_to_provider` signature (the single resolution choke point)
`model_provider.py:264-265`:
```python
def route_to_provider(decision: "RouteDecision", *, mode: str = "default",
                      local_eligible: bool = False) -> ProviderResolution:
```
First-available-candidate logic at `model_provider.py:319-333`; `primary = next(c for c in candidates if c.available)`.

---

## 2. `model_provider.py` — shapes & extension points

- `ProviderPolicy` (`model_provider.py:195-216`): frozen dataclass `{mode, preference_order: tuple[Provider,...], eco_first, pinning_allowed, custom_policy_ready, description}`.
- `policy_for_mode(mode)` (`:260-261`) → `_POLICIES[normalize_mode(mode)]`; `_POLICIES` defined `:222-244` for `simple|dev|your_own`.
- Availability model (`:13-18`, `:118-189`): `configured` = env/flag presence (boolean only), `enabled` = Vance routes to it (only OpenClaw today), `available = enabled AND configured`. Ollama's `available` is computed by its own adapter `info()` (`ollama_provider.py:160-185`): `active(flag) AND reachable AND models`.
- How Ollama becomes resolvable: `route_to_provider` only adds Ollama as an available candidate when **`local_eligible=True` AND `info.available`** (`model_provider.py:295-312`).

**Extension point — a privacy constraint:** add an optional `privacy_required: bool = False` (and/or `forbid_cloud: bool = False`) parameter to `route_to_provider`. When set:
- In the candidate loop (`:288-317`), mark every non-LOCAL provider (`Provider.OPENCLAW`, all `DIRECT_API`) as **`available=False`** with reason `"cloud forbidden by privacy policy"`.
- After the loop, if no available (i.e. local) candidate exists, do **not** fall through to OpenClaw. Return a `ProviderResolution` with `provider=Provider.NONE`, `reason="privacy_blocked_no_local_provider"`, so callers can refuse honestly (never silently downgrade to cloud).
- Add `privacy_required: bool` to `ProviderResolution` + its `public()` (`:94-115`) for observability.

This keeps the existing `local_eligible=False` default byte-identical (privacy params default off).

---

## 3. Ollama capability gating — reuse for "capable local available?"

`ollama_provider.py`:
- `enabled()` (`:39-41`) ← `config.provider_ollama_enabled()` (`config.py:171-175`, env `VANCE_PROVIDER_OLLAMA_ENABLED`, default OFF).
- `reachable(force=)` (`:134-151`) lazy/cached probe, never throws, never probes when disabled.
- `usable_models(force=)` (`:60-82`) → list of local model names (from `/api/tags`).
- `model_for_tier_available(tier)` (`:117-131`) → concrete local model or None.
- `OLLAMA_PROVIDER.info().available` (`:160-185`) = `flag AND reachable AND models`.
- `status()` (`:239-259`) → secret-free diagnostics incl. `available`, `usable_models`, `t1_model`.

**Reuse:** a `capable_local_available(tier="T1") -> bool` helper in the new privacy_router simply wraps `OLLAMA_PROVIDER.info().available` (or `bool(model_for_tier_available(tier))`). No new probing logic — reuse the cached one.

---

## 4. `receipt_builder` — where to attach a `privacy` block

- Build site: `build_receipt(task_id)` assembles the receipt dict at `receipt_builder.py:171-229`. Evidence is added via `_build_evidence(...)` (`:38-115`) and attached at `:221` (`"evidence": evidence`).
- State source: `state = task.state_json or {}` (`:163`). The privacy decision must be persisted into `task.state_json` by the task engine (booleans/enums/reason-tags only) so the receipt can read it the same way `payment_policy.applied` reads `state.get("payment_blocked")` (`:214-219`).

**New `privacy` block** (insert alongside `"payment_policy"` at `receipt_builder.py:214`, read from `state.get("privacy", {})`):
```python
"privacy": {
    "privacy_level": state.get("privacy_level"),            # "normal"|"private"|"highly_sensitive"
    "classification_reason": state.get("privacy_reasons", []),  # list[str], NO raw content
    "provider_selected": state.get("privacy_provider"),    # "ollama"|"openclaw"|"none"
    "local_required": bool(state.get("privacy_local_required", False)),
    "cloud_fallback_approved": bool(state.get("privacy_cloud_fallback_approved", False)),
    "blocked": bool(state.get("privacy_blocked", False)),   # refused (no local, cloud forbidden)
    "secrets_detected": bool(state.get("privacy_secrets_detected", False)),
},
```
- `classification_reason` carries **reason tags** (e.g. `"matched:medical_keyword"`, `"secret:api_key_pattern"`), never the matched substring or prompt.
- **secret_redactor confirmation:** `secret_redactor.install()` (`secret_redactor.py:47-54`) adds a `SecretRedactFilter` to the **root logger + all handlers**, so any log line is redacted (`redact()` `:26-29`). Receipts/diagnostics never embed raw content by construction; the redactor is the second line of defence for logs. The new fields are enums/booleans/reason-tags — there is no content to leak. A test (T5 below) JSON-dumps the receipt and asserts no `sk-`/`bearer`/prompt substring appears.

---

## 5. Diagnostics + readiness items

### diagnostics `runtime.privacy_routing`
- Assembly point: `routes/health.py:84-171` `diagnostics()`; the `runtime` dict literal at `:124-170`. Each sub-block is a lazy `_xxx_status()` helper (e.g. `_local_routing_status` `:244-246`, `_model_provider_status` `:239-241`).
- **Add** a key `"privacy_routing": _privacy_routing_status()` after `"local_routing"` (`:163`), and define `_privacy_routing_status()` near `:244` that calls `privacy_router.status()`.
- Schema (booleans/enums/counts ONLY — no content):
```json
"privacy_routing": {
  "enabled": true,
  "default_level": "normal",
  "per_mode_defaults": {"simple": "normal", "dev": "normal", "your_own": "normal"},
  "local_provider_available": false,
  "cloud_fallback_policy": "block",        // "block" | "approve"
  "highly_sensitive_local_only": true,
  "recent": {"classified": 0, "blocked": 0, "routed_local": 0, "cloud_fallback_approved": 0},
  "secrets_never_to_cloud": true,
  "secrets_exposed": false
}
```
  Mirror the `local_text.status()` ledger pattern (`local_text.py:108-119`) — a bounded counter, names/counts only.

### readiness item "Local privacy routing"
- Structure: `readiness.py` probes are `_xxx()` funcs returning `_item(key, label, category, status, detail, hint)` (`:20-23`), registered in `_PROBES` (`:195-211`), run by `run_readiness()` (`:214-233`). `_safe()` (`:26-33`) degrades any failing probe to `warn`, never raises.
- **Add** `_privacy_routing()` returning a `_item(...)` in the `"intelligence"` category and register it in `_PROBES` (after `_local_eco` at `:206`):
  - `ready` — privacy routing enabled AND a capable local provider available (highly_sensitive can be served locally).
  - `warn` — enabled but no local provider (`highly_sensitive` work will be **blocked/refused** until Ollama is up) → hint: `"Enable VANCE_PROVIDER_OLLAMA_ENABLED=1 + pull a model so private work can run locally."`
  - `blocked` — reserved (privacy routing misconfigured in a way that breaks a core capability); default to `warn` otherwise.

---

## 6. `config.py` — flag pattern + per-mode defaults

- Pattern: env→bool via `_truthy(name, default="")` (`config.py:146-147`); env→enum via a normalize+validate function with safe fallback (see `vance_mode_raw`/`vance_mode` `:153-168`). `vance_mode()`:
  ```python
  def vance_mode() -> str:
      m = vance_mode_raw()              # VANCE_MODE, hyphens→underscores, default "simple"
      return m if m in VANCE_MODES else "simple"   # invalid → safest mode
  ```
- Mode-keyed policy precedent: `browser_approval_actions()` (`:214-242`) forces the strict set in `simple` mode and honors per-class env toggles only in `dev`/`your_own`. Privacy defaults follow the same shape.

**New config functions:**
```python
PRIVACY_LEVELS = ("normal", "private", "highly_sensitive")

def privacy_routing_enabled() -> bool:           # VANCE_PRIVACY_ROUTING_ENABLED, default OFF
    return _truthy("VANCE_PRIVACY_ROUTING_ENABLED")

def privacy_default_level() -> str:              # VANCE_PRIVACY_DEFAULT_LEVEL, enum, default "normal"
    raw = os.environ.get("VANCE_PRIVACY_DEFAULT_LEVEL", "normal").strip().lower()
    # per-mode override: simple mode is most cautious
    if raw not in PRIVACY_LEVELS:
        raw = "private" if vance_mode() == "simple" else "normal"
    return raw

def privacy_cloud_fallback_policy() -> str:      # VANCE_PRIVACY_CLOUD_FALLBACK, "block"|"approve"
    v = os.environ.get("VANCE_PRIVACY_CLOUD_FALLBACK", "block").strip().lower()
    return "approve" if v == "approve" else "block"   # block by default (cf. browser_payment_policy:277-286)

def privacy_secrets_never_cloud() -> bool:       # hard invariant; default ON, NOT disableable in simple
    if vance_mode() == "simple":
        return True
    return os.environ.get("VANCE_PRIVACY_SECRETS_NEVER_CLOUD", "1").strip().lower() \
        not in {"0", "false", "no", "off"}
```
Flag names (canonical): `VANCE_PRIVACY_ROUTING_ENABLED`, `VANCE_PRIVACY_DEFAULT_LEVEL`, `VANCE_PRIVACY_CLOUD_FALLBACK`, `VANCE_PRIVACY_SECRETS_NEVER_CLOUD`.

---

## 7. Risk engine / payment_guard / secret_redactor — secret detection reuse

- **Existing classifier infra to extend (do NOT duplicate):** both `payment_guard.py` and `risk_engine.py` use the same idiom — a `list[tuple[name, re.Pattern]]` scanned by `classify*` returning a `@dataclass` decision with `matched: list[str]`.
  - `risk_engine._HIGH` already has `("expose_external", re.compile(r"...(password|secret|token|ssn|credit card|private key)..."))` (`risk_engine.py:38-39`) → existing secret/credential keyword anchor.
  - `payment_guard._BLOCK_PATTERNS` (`:23-33`) includes `card`/`cvv`/`bank`/`crypto` patterns — financial-secret signals.
- **Plan:** the new `privacy_classifier` defines its OWN `_SECRET_PATTERNS` (api keys `sk-...`, JWTs `eyJ...`, AWS keys, private-key headers, `password=`, `cvv`) **modeled on** the `secret_redactor._PATTERNS` list (`secret_redactor.py:13-23`) — reuse those exact regexes so detection and redaction stay consistent. When a secret pattern matches, the classifier returns level `highly_sensitive` with `forbid_cloud=True` (a HARD route to local-only, or refuse if no local) — the privacy analogue of the payment hard-block.
- `secret_redactor.redact(text)` (`:26-29`) is reused as a final sanitizer on any reason tag that risks echoing matched text (belt-and-suspenders), though reason tags are by design label-only.

---

## 8. Approvals engine — reuse for cloud fallback

- Create: `approval_engine.request_approval(task_id, action_type, title, summary, reason, risk_level="high", destination=, data_involved=, proposed_payload=, editable_fields=, step_id=)` → `Approval` (`approval_engine.py:23-50`). Persists via `APPROVAL_STORE.create` (`approval_store.py:35-38`).
- Wait: `await approval_engine.wait_for_decision(appr.id, timeout=None)` → `(decision, note)` where decision ∈ `approved|denied|expired|cancelled` (`approval_engine.py:53-56`). Timeout = auto-deny ceiling (`approval_store.py:79-93`); nothing auto-approves.
- Resolve (HTTP side): `approval_engine.resolve(approval_id, decision, note)` (`:59-61`), reached via `POST /api/v3/autonomy/approve/{id}` (`routes/approvals.py:50-57`), `POST /api/v3/approvals/{id}/approve|deny` (`:73-88`), or `POST /autonomy/resume` (`routes/chat.py:93-114`).
- Engine usage precedent: `task_engine._high_risk_flow` (`task_engine.py:360-415`) is the exact pattern to mirror — request → `TASK_STORE.update(status="waiting_approval")` → emit `approval_required` → `await wait_for_decision` → branch on decision.

**Plan:** when `privacy_level ∈ {private, highly_sensitive}`, no capable local provider exists, AND `privacy_cloud_fallback_policy()=="approve"`, create an approval with `action_type="privacy_cloud_fallback"` and reuse `_high_risk_flow`'s wait/branch. Approved → proceed via OpenClaw (record `cloud_fallback_approved=True`); denied/expired → refuse honestly (status `failed`, `status_reason="privacy_cloud_fallback_denied"`). For `highly_sensitive` with `forbid_cloud=True` (secrets), the approval path is **not offered** — it's a hard block regardless of policy.

---

## 9. Existing tests to mirror & TestClient/flag setup

- `conftest.py:14-33` sets `VANCE_DISABLE_OPENCLAW=1`, `VANCE_DEV_MODE=1`, temp device store; provides the `client` TestClient fixture; `DEV = {"Authorization": "Bearer dev-token"}`.
- Mirror these:
  - `test_model_provider.py` — resolution + diagnostics + secret-free assertions (`:32-98`); `test_diagnostics_includes_provider_resolution` is the template for the new `runtime.privacy_routing` diagnostics test.
  - `test_local_text.py` — `_make_live(monkeypatch)` pattern to fake an available Ollama (`:27-31`); byte-identical-default proof (`:56-63`); honest-fallback proof (`:95-104`); endpoint+status (`:120-138`).
  - `test_risk_engine.py` — parametrized classifier table (`:10-64`) → template for the privacy classifier test table.
  - `test_receipt_builder.py` — `_seed_task` + `build_receipt` + state-derived field assertions (`:11-53`) → template for the receipt `privacy` block test.
- Runner: `scripts/alpha_smoke.py` (in-process TestClient, OpenClaw hard-disabled, `:24-45`) — add a privacy guardrail check (highly_sensitive cannot reach cloud) so it's exercised by both the CLI and `test_alpha_smoke.py`.

---

## PLAN — concrete deliverables

### New files
1. **`app/services/privacy_classifier.py`** — conservative, explainable classification.
   ```python
   from dataclasses import dataclass, field
   from enum import Enum

   class PrivacyLevel(str, Enum):
       NORMAL = "normal"
       PRIVATE = "private"
       HIGHLY_SENSITIVE = "highly_sensitive"

   @dataclass
   class PrivacyDecision:
       level: PrivacyLevel
       reasons: list[str] = field(default_factory=list)   # reason TAGS, never raw content
       forbid_cloud: bool = False        # True for secrets/credentials (hard local-only)
       secrets_detected: bool = False
       matched_categories: list[str] = field(default_factory=list)
       def public(self) -> dict: ...     # enums/bools/tags only

   # pattern tables modeled on payment_guard / risk_engine / secret_redactor
   _SECRET_PATTERNS: list[tuple[str, re.Pattern]]      # reuse secret_redactor regexes
   _HIGHLY_SENSITIVE_PATTERNS: list[tuple[str, re.Pattern]]  # medical, legal, financial-account, gov-id
   _PRIVATE_PATTERNS: list[tuple[str, re.Pattern]]     # personal names/addresses/"confidential"/"private"

   def classify_privacy(message: str, *, default_level: PrivacyLevel | None = None) -> PrivacyDecision:
       """Conservative: any secret → HIGHLY_SENSITIVE + forbid_cloud; on ambiguity, escalate up."""

   def status() -> dict: ...   # category counts only, secret-free
   ```

2. **`app/services/privacy_router.py`** — bridges classifier → resolver → approval, owns diagnostics/readiness state.
   ```python
   from app.services.privacy_classifier import classify_privacy, PrivacyLevel, PrivacyDecision

   def capable_local_available(tier: str = "T1") -> bool: ...   # wraps OLLAMA_PROVIDER.info().available

   @dataclass
   class PrivacyRouting:
       decision: PrivacyDecision
       provider_selected: str        # "ollama" | "openclaw" | "none"
       local_required: bool
       cloud_fallback_needed: bool   # private/highly_sensitive + no local + policy=="approve"
       blocked: bool                 # refused: cloud forbidden and no local
       reason: str

   def plan_privacy_route(message: str, *, mode: str = "default") -> PrivacyRouting:
       """Decide: local? cloud? approval-gated? hard-block? — NO content stored."""

   async def enforce_for_task(task_id, request_id, message, *, mode) -> PrivacyRouting | None:
       """Task-engine hook: classify, gate, optionally request+await cloud-fallback approval,
       persist booleans/enums into task.state_json['privacy*'], emit events. Returns None when
       privacy routing is disabled (→ unchanged path)."""

   def to_state(routing: PrivacyRouting) -> dict: ...   # the privacy_* keys for state_json
   def status() -> dict: ...                            # runtime.privacy_routing schema (§5)
   def readiness_item() -> dict: ...                    # the readiness _item (§5)
   ```

### Modified files (minimal, additive, default-off)
- `app/services/model_provider.py`: add `privacy_required: bool=False` to `route_to_provider` (`:264`) + `ProviderResolution.privacy_required` (`:94-115`); when set, mark non-LOCAL candidates unavailable and return `Provider.NONE` if no local candidate (no OpenClaw fallthrough).
- `app/services/task_engine.py`: call `await privacy_router.enforce_for_task(...)` in `_run` right after `risk = classify_risk(...)` (`:209`); for `blocked`/`denied`, branch to an honest failure like `pay.blocked` (`:260-277`); for local-only, route the eligible-text path / OpenClaw-forbidden flow; persist `privacy_*` into `state_json`.
- `app/services/local_text.py`: in `run_quick_text` (`:54-63`), classify privacy; if `highly_sensitive`+no-local → refuse (not the cloud `_fallback`); pass `privacy_required` into `route_to_provider`.
- `app/services/receipt_builder.py`: add the `"privacy"` block (`:214` neighborhood) reading `state.get("privacy*")`.
- `app/routes/health.py`: add `"privacy_routing": _privacy_routing_status()` to the `runtime` dict (`:163`) + the helper (`:244`).
- `app/services/readiness.py`: add `_privacy_routing()` + register in `_PROBES` (`:206`).
- `app/config.py`: add the four privacy flag functions (§6).

### Config flag names
`VANCE_PRIVACY_ROUTING_ENABLED` (bool, default OFF) · `VANCE_PRIVACY_DEFAULT_LEVEL` (enum normal|private|highly_sensitive) · `VANCE_PRIVACY_CLOUD_FALLBACK` (block|approve, default block) · `VANCE_PRIVACY_SECRETS_NEVER_CLOUD` (bool, default ON; forced ON in simple mode).

### Receipt `privacy` block schema
See §4 — `{privacy_level, classification_reason[], provider_selected, local_required, cloud_fallback_approved, blocked, secrets_detected}`.

### Diagnostics `runtime.privacy_routing` schema
See §5 — `{enabled, default_level, per_mode_defaults, local_provider_available, cloud_fallback_policy, highly_sensitive_local_only, recent{classified,blocked,routed_local,cloud_fallback_approved}, secrets_never_to_cloud, secrets_exposed:false}`.

### Readiness item
`key="privacy_routing"`, `label="Local privacy routing"`, `category="intelligence"`, status ready/warn/blocked + hint (see §5).

### Test list (the 5 guarantees)
- **(a) Local-only can't be bypassed for `highly_sensitive`.** `test_privacy_router.py`: with Ollama UNavailable and `highly_sensitive`/secret input, `route_to_provider(..., privacy_required=True)` returns `Provider.NONE` (never OpenClaw); `enforce_for_task` ends the task `failed`/refused; assert no OpenClaw flow invoked. Mirror `test_local_text.py:73-79`.
- **(b) Normal tasks resolve byte-identically.** With flag OFF (and with `normal` classification), `model_router.route(...).provider_resolution.provider is Provider.OPENCLAW` and `model == "vance-t1-neutral"`, `fallback_chain == ["ollama","openrouter","anthropic","openai"]`. Mirror `test_model_provider.py:32-43` + `test_behavior_unchanged_vs_raw` (`:45-55`).
- **(c) Private + cloud-fallback requires explicit approval when configured.** With `VANCE_PRIVACY_CLOUD_FALLBACK=approve`, `private` input, no local: `enforce_for_task` creates a `privacy_cloud_fallback` approval; before resolve → task `waiting_approval`; approve → proceeds (`cloud_fallback_approved=True`); deny → refused. Mirror `_high_risk_flow` + `test_risk_engine`/approval route tests; resolve via `POST /api/v3/approvals/{id}/approve`.
- **(d) Secrets never routed to cloud.** Input containing an API key / private-key header → `classify_privacy` returns `highly_sensitive`, `forbid_cloud=True`, `secrets_detected=True`; resolution is local-only or refuse; approval path NOT offered even with policy=approve. Mirror `payment_guard` hard-block tests.
- **(e) No raw content in receipt/diagnostics.** Seed a task with a secret-bearing prompt; `build_receipt(...)` then `json.dumps(receipt)` contains the level/reason-tags but NOT the prompt text, no `sk-`/`bearer`; `GET /api/v3/diagnostics` `runtime.privacy_routing` has `secrets_exposed is False` and no content. Mirror `test_model_provider.py:75-89` (`test_status_is_secret_free`) + `test_receipt_builder.py`.

Run all via `cd vance-core && VANCE_DISABLE_OPENCLAW=1 VANCE_DEV_MODE=1 python -m pytest app/tests/ -q` and add a privacy guardrail to `scripts/alpha_smoke.py`.
