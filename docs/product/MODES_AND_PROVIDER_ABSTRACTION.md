# Vance — Modes & Provider Abstraction (design)

> Date: 2026-06-03 · Branch: `claude/vance-app-finish` · Status: **design + P6.1 foundation shipped (decision-only, no behavior change).**
> Companion to `VANCE_FEASIBILITY_ARCHITECTURE_ROADMAP.md` (§2, §6) and `VANCE_VISION_ALIGNMENT_REVIEW.md`.
> Decisions locked: provider strategy = **Ollama + OpenRouter + OpenClaw** (OpenAI/Anthropic also declared); first connector = **Gmail (draft-first)**; beta autonomy = **draft-first**.

This document defines (a) the **Simple / Dev / Your Own** mode model and (b) how the **Vance-native provider abstraction** behaves per mode. P6.1 shipped the *interface + resolution + diagnostics* with **no traffic routed to any new provider**. Everything that would route real traffic to OpenRouter/Ollama/direct APIs is **deferred** and called out below.

---

## 1. Why a Vance-native provider abstraction

Today Vance delegates the concrete model choice to OpenClaw — so "multi-model orchestration" and "cheaper by default" are not yet things Vance *owns*. The abstraction (`services/model_provider.py`) is the seam that lets Vance own model selection **later** without destabilizing the live path **now**:

- The tier router (`model_router.route()`) still decides **T0/T1/T2** exactly as before (cost/token/tier outcomes are byte-for-byte identical — verified against `_route_raw` in tests).
- A new step, `route_to_provider(RouteDecision) → ProviderResolution`, **labels** which provider/model that tier resolves to. Today every LLM tier resolves to **OpenClaw** (the only *enabled* provider). The result is attached to the decision (`provider_resolution`) purely for observability and surfaced in diagnostics.
- Future providers are **declared, not wired**: OpenAI, Anthropic, OpenRouter, Ollama appear as PLANNED candidates with honest availability (`configured` = env-presence boolean only; `enabled`/`available` = `False`). No secret is ever read or emitted.

**Honesty contract:** `configured` = prerequisite present (boolean, never the value) · `enabled` = Vance routes to it (only OpenClaw today) · `available` = `enabled AND configured`. A provider is never reported available unless it truly is.

---

## 2. The three modes

Modes are a **UI + defaults profile**, not a capability floor. The **safety spine is identical in every mode** — payment/credential/checkout stays hard-gated, approvals/receipts/budget always apply. Modes change *what is exposed* and *what the defaults are*, never whether the guards run.

### Simple — "just help me"
- **Who:** everyday people (13→70), non-technical.
- **UI:** minimal; chat-first; presets; plain-language receipts ("here's what I did").
- **Provider behavior:** **eco-first**. Prefer the cheapest tier that fits; once wired, prefer **local Ollama** for T0/cheap intents and a **cheap OpenRouter/OpenClaw model** for T1; escalate to a strong tier only on retry/large-context. The user never picks a model — Vance picks the cheapest capable one.
- **Autonomy default:** `ASK_ALWAYS` (draft-first everywhere).
- **Config surface:** themes/personality/connectors on; raw model/provider config **hidden**.

### Dev — "let me tune it"
- **Who:** developers, power users tuning a workflow.
- **UI:** full visibility — tier decisions, provider resolution, receipts, OpenClaw/Hermes config, eval harness.
- **Provider behavior:** can **pin a tier→provider/model map** and a **fallback chain** (e.g., T1→Ollama→OpenRouter→OpenClaw); can enable a local model tier; can force a provider for a task.
- **Autonomy default:** `AUTO_SAFE` available; still hard-gated for risky classes.
- **Config surface:** everything in Simple **plus** model/provider routing, prompt templates, budgets, OpenClaw session config.

### Your Own — "I'll bring my own"
- **Who:** experts running companies / large research; need extensibility.
- **UI:** fully customizable; bring-your-own MCP/skills/connectors/themes; custom routing policies.
- **Provider behavior:** define **arbitrary provider policies** (per-agent, per-connector, per-budget), register custom providers/endpoints (e.g., a private OpenRouter key, a self-hosted model), and compose them in the orchestration layer.
- **Autonomy default:** up to `POWER` for low-risk classes **with explicit spend caps**; money/credential always gated.
- **Config surface:** unrestricted config + plugin surface (deferred to V1/Enterprise).

> **Status (P6.2 shipped):** the **backend** mode model now exists — `VANCE_MODE` (`simple|dev|your_own`, default `simple`) + a per-mode `ProviderPolicy` that orders the declared provider preference/fallback chain. **Runtime behavior is still unchanged**: OpenClaw remains the only enabled provider, so the *resolved* provider is OpenClaw in every mode — the policy only shapes the (future) fallback order. The **frontend** mode scaffold and any real per-mode *execution* difference are deferred (see §7).

---

## 3. How provider routing changes per mode (target)

| Aspect | Simple | Dev | Your Own |
|---|---|---|---|
| Who picks the model | Vance (cheapest capable) | User may pin tier→provider | User defines full policy |
| Default tier preference | eco-first (local → cheap) | configurable | configurable per agent/connector |
| Fallback chain | Vance-managed | user-editable | arbitrary, per-policy |
| Local (Ollama) tier | auto-used when available | toggle + configure host | required/optional per policy |
| OpenRouter | used for cheap breadth | selectable per task | bring-your-own key/policy |
| Visibility of resolution | hidden (friendly recap) | full (tiers + providers) | full + custom telemetry |
| Autonomy ceiling | ASK_ALWAYS | AUTO_SAFE | up to POWER w/ caps |

All of the above flows through the **same** `route_to_provider`, parameterized by `mode` (already a pass-through arg) and a future `ProviderPolicy`. The safety spine does not vary by mode.

---

## 4. Provider roles (locked strategy)

- **OpenClaw — execution foundation (keep).** Remains the runtime that actually executes sessions/tools/web_search/device-auth. Even when Vance owns model *selection*, OpenClaw stays the execution path for agentic/tool work. The provider abstraction's `EXECUTION` kind = "routed through OpenClaw." Live gateway status stays in `diagnostics.openclaw` (separate from routing availability).
- **Ollama — local/eco tier (cheap & green).** On-device models for T0/cheap T1 intents → near-zero marginal cost, no token burn, offline-capable. This is how Vance delivers "cheaper by default" and the eco value. Detected via `OLLAMA_HOST` presence (boolean); **not routed in P6.1**.
- **OpenRouter — breadth + cost optimization.** One API → many models with transparent pricing; lets Vance pick the cheapest capable model per task and add breadth without N integrations. Detected via `OPENROUTER_API_KEY` presence; **not routed in P6.1**.
- **OpenAI / Anthropic — direct API (optional premium/quality).** Declared and configured-by-env-presence; used when a user/policy wants a specific frontier model directly. **Not routed in P6.1.**

**Default fallback order (declared, not yet routed):** `ollama → openrouter → anthropic → openai`, with OpenClaw as the execution primary. This is what `ProviderResolution.fallback_chain` reports today.

---

## 5. How future orchestration uses the abstraction

When the **orchestrator** (P6.2/P7) decomposes a task into subtasks and assigns them to preset agents, each subtask calls `model_router.route(...)` → `route_to_provider(...)` to get a `ProviderResolution`. The orchestrator then:
1. Picks the **primary** provider/model (cheapest capable for the subtask's tier + the active mode/policy).
2. Keeps the **fallback chain** for retry/escalation (e.g., local fails → OpenRouter → OpenClaw).
3. Records the chosen provider/model in the **subtask receipt** (cost attribution per provider — enables the eco/cost dashboard).
4. Stays under the **budget guard** across the whole subtask tree.

Because the resolution is already attached to every `RouteDecision`, the orchestration and receipt layers get provider attribution **for free** the moment real adapters land — no rework of the router.

---

## 6. What P6.1 shipped vs what's deferred

**Shipped (this slice):**
- `ModelProvider` protocol, `ProviderInfo`/`ProviderCandidate`/`ProviderResolution` models.
- `route_to_provider()` — OpenClaw-only routing; planned providers as disabled candidates.
- `provider_catalog()` with honest, secret-free availability.
- `model_router.route()` attaches `provider_resolution` (observability-only; outcomes unchanged).
- `diagnostics.runtime.model_provider` surface; `secrets_exposed: False`.
- Tests (+7) + offline alpha smoke GREEN.

**Deferred (do NOT build until sequenced):**
- **Concrete provider adapters** (the `complete()` method) for OpenAI/Anthropic/OpenRouter/Ollama — real API calls, real keys.
- **`VanceMode` config + per-mode `ProviderPolicy`** routing (Simple eco-first, Dev pinning, Your Own custom).
- **Cost attribution per provider** in receipts (depends on adapters + browser-use `tokens/` vendor).
- **Local model detection beyond env hint** (ping Ollama, list models).
- **Frontend** mode scaffold + provider/eco UI.
- **Orchestrator** consumption of the resolution (P6.2/P7).
- **Multi-agent orchestration, connectors (Gmail), native control, real sends** — explicitly out of P6.

**Guardrails carried forward:** no new secrets; no fake availability; OpenClaw stays the execution foundation; safety spine identical across modes; `ghost-web` + dashboard untouched.

---

## 7. P6.2 update — VanceMode config + ProviderPolicy (shipped)

**What changed (backend only, no runtime behavior change):**
- `VANCE_MODE` env (`simple` | `dev` | `your_own`, default `simple`) via `config.vance_mode()` / `vance_mode_raw()` / `vance_mode_valid()`. Hyphens normalized (`your-own` → `your_own`). An **invalid** value falls back SAFELY to `simple` and is reported honestly (`valid=False`, raw value preserved). No secrets, no provider calls.
- `ProviderPolicy` + `policy_for_mode(mode)` in `services/model_provider.py`. Declared per-mode preference orders:
  - **Simple** — `ollama → openrouter → openclaw → anthropic → openai` (eco-first; cheapest/local preferred; model choice hidden).
  - **Dev** — `openclaw → ollama → openrouter → anthropic → openai` (runtime-first; `pinning_allowed=True`).
  - **Your Own** — same default order as Dev but `custom_policy_ready=True` (bring-your-own providers/endpoints/policies later).
- `route_to_provider(decision, *, mode)` now resolves the mode (`"default"`/None → active `VANCE_MODE`), orders candidates by the policy, and resolves to the **first AVAILABLE** candidate — which is **OpenClaw in every mode** (the only enabled provider). The per-mode difference is visible only in the **declared `preference_order` / `fallback_chain`**, never in the resolved provider/model/tier/cost.
- Diagnostics: `runtime.vance_mode` `{active, valid, configured_raw, description, policy_summary, available_modes}` and `model_provider.{active_mode, policy}`. `secrets_exposed:false`.

**How this supports Simple / Dev / Your Own:** the mode now has a real backend home — the active mode is observable end-to-end and the eco-first (Simple) vs runtime-first (Dev/Your-Own) intent is encoded as policy, ready for the frontend mode scaffold and (later) real adapters to consume. The safety spine is unchanged and identical across modes.

**Why no runtime behavior changed yet:** no provider adapter exists, so only OpenClaw is *available*; the policy can reorder preferences but cannot route to a disabled provider. Resolution therefore stays `OpenClaw / vance-t1-neutral / Tx` exactly as before — verified against `_route_raw` in tests.

**Deferred → P6.3+:** real per-mode *execution* difference requires a concrete adapter (recommend **Ollama** first — no secret); explicit Dev **pinning** (tier→provider/model map) and Your-Own **custom policy** input; per-provider cost attribution in receipts; the **frontend** `VanceMode` scaffold + provider/eco UI. Still out of scope: multi-agent orchestration, Gmail connector, native control, real sends.