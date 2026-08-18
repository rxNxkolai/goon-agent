# Vance — Product Copy Audit

**Date:** 2026-06-03
**Scope:** Every user-facing string in `ghost-desktop/src` that describes, positions, or sells Vance — views, empty states, onboarding/auth, tooltips, section subtitles, card descriptions, mode descriptions, theme descriptions, provider/model descriptions, command-palette labels, agent templates/personas.
**Status:** READ-ONLY audit. No source files were modified. All rewrites below are paste-ready strings sized to their existing UI slot.

## Positioning truth used throughout

Vance is a **Personal AI Agent Work OS** — it helps you plan, execute, automate, and manage work across your computer. It combines autonomous agents, browser/tool execution, memory, approvals, receipts, orchestration, and personalization in one accessible app. Constraints preserved in every rewrite: approvals / draft-first behavior, setup requirements, some features blocked, **payments hard-blocked**.

Standard terminology (preferred · avoided): **Personal AI Agent Work OS** (not "workspace / dashboard / chatbot / assistant panel") · **Agent** · **Task** · **Work** · **Approval** · **Receipt** · **Memory** · **Trust** · **Personalization** · **Automation**.

---

## 1. Weak descriptions found

| File:line | Current string | Why it's weak |
|---|---|---|
| `src/components/views/SettingsView.tsx:652` | "Vance is yours. A monochrome workspace for working with an AI team." | The single most important positioning line in the app. Sells Vance via **visual style** ("monochrome") and calls it a **"workspace"** — both banned. Says nothing about what Vance *does* (plan/execute/automate work, approvals, receipts, memory). Undersells a Work OS as a styling choice. |
| `src/components/views/SettingsView.tsx:655` | "v3 · beta" | Fine as a version tag, but the About card has no product statement, no autonomy/approvals explanation, no "who it's for." About is the natural home for the full positioning and is currently a 2-line stub. |
| `src/components/views/AuthScreen.tsx:45` | "Vance is yours." | First impression on the sign-in screen. Evocative but empty — a new user learns nothing about what Vance is or does. No capability, no trust signal. |
| `src/components/views/AuthScreen.tsx:48` | "Sign in with email — we'll send a magic link." | Mechanically fine; misses the one chance under the hero to state the value proposition before the email field. |
| `src/components/views/WorkspaceView.tsx:228-230` | "What should Vance handle?  Vance is yours." | Home idle subtitle. "Vance is yours" repeats the auth line without adding meaning. Doesn't hint at the breadth (research, browser, drafting, automation, multi-step). Reads thin under a 36px greeting. |
| `src/lib/themes/presets.ts:168` & `SettingsView.tsx:707` | Vance theme: "The blank canvas." | Theme descriptions are **pure visual-style** language. "Blank canvas" describes a look, not the product. Acceptable as artistic flavor but should carry a thread of the Vance idea (clarity, yours, focus) without describing color. |
| `src/lib/themes/presets.ts:169-175` & `SettingsView.tsx:724-833` | Night "For evening work." · Library "For deep focus." · Garden "Calm and organic." · Studio "For maker mode." · Flower "Soft and curious." · Cosmic "Deep space focus." · Warm "Late afternoon glow." | All eight theme blurbs lean on mood/visual-style only. Dev-only today, but they're product copy. They can be more evocative and premium while staying honest (no overclaim). |
| `src/components/vance/ThinkingStream.tsx:31` | `vance: { name: "Vance", role: "Assistant" ... }` | Labels Vance an **"Assistant"** — a banned framing. Vance is the Agent Work OS / the lead Agent, not an assistant-panel role. Visible in the live "working" surface during every task. |
| `src/components/views/WorkspaceView.tsx:14-20` & `WorkspaceView.tsx:643` (`VANCE_DEFAULT.role = "General"`) | Agent picker shows Vance with role **"General"** | "General" is a flat, characterless role label for the primary Agent. Undersells Vance as the do-anything lead Agent. |
| `src/components/views/SettingsView.tsx:314` | "Your conversations and agents are stored locally. Telemetry is opt-in. Vance never sells your data." | Good trust content, but "conversations and agents" frames Vance as a chat tool. Could use Work-OS terminology (work, memory, receipts) and reinforce local-first as a feature, not a footnote. |
| `src/components/views/SettingsView.tsx:266-268` | Autonomy modes: Manual "Pause before every action." · Safe "Run low-risk; ask for risky." · Auto "Most tasks auto; flag high-risk." · Power "Most autonomous. Risky." | "Power … Risky." is blunt and slightly alarming without framing it as *opt-in, still-capped*. The set doesn't connect autonomy to the approvals/receipts safety story. Minor polish opportunity. |
| `src/hooks/useSettings.ts:33-39` | Model descriptions: "Fast, cost-efficient" (×2), "Balanced quality and speed", "Advanced reasoning", "Maximum capability" | Generic AI-spec phrasing. Acceptable but flavorless; "Maximum capability" / "Advanced reasoning" are mild overclaim-adjacent buzzwords. Low priority. |
| `src/components/views/SimpleModeView.tsx:503` | "Vance reads these to personalize how it helps." | Slightly flat. Personalization is a pillar; the line can be warmer and more confident without overclaiming. |
| `src/components/views/SettingsView.tsx:180` | "Assistant name" / hint "What Vance calls itself in greetings." | Label "Assistant name" uses the banned "assistant" frame for a core personalization control. |
| `src/components/sidebar/Sidebar.tsx:604` | Account row sub-text: "{online} · safe mode" | "safe mode" is undefined jargon to a new user. It's true (approvals/payment-blocked) but reads like a degraded state rather than a deliberate trust posture. |
| `src/components/search/SearchModal.tsx:212` | Placeholder "Search chats, agents, tasks, settings…" | Uses "chats" and "tasks" — should align to standardized terms (conversations / Work). Minor. |
| `src/components/views/AgentsView.tsx:77` | "Your team." + "{n} agents · {n} active · {n} idle" | Strong and on-brand. No change needed — noted as a positive anchor for the language system. |

---

## 2. Rewritten descriptions (paste-ready)

> Lengths matched to the existing slot. Strings preserve all real constraints (approvals, draft-first, setup, payments blocked).

| Location | Old → New |
|---|---|
| `SettingsView.tsx:652` (About body) | "Vance is yours. A monochrome workspace for working with an AI team." → **"Vance is your personal AI agent work OS — it plans, runs, and automates real work across your computer. Agents browse, draft, and act for you; you approve anything risky, and every run leaves a receipt."** |
| `SettingsView.tsx:650` (About card title, currently "Vance") | "Vance" → **"Vance"** (keep) — add the one-liner directly beneath (see §6 About direction for the full block). |
| `AuthScreen.tsx:45` (hero) | "Vance is yours." → **"Vance is yours."** *(keep — it earns its place as the brand line)* |
| `AuthScreen.tsx:48` (sub-hero) | "Sign in with email — we'll send a magic link." → **"Your personal AI agent work OS — plan, run, and automate work across your computer. Sign in with email and we'll send a magic link."** |
| `WorkspaceView.tsx:228-230` (Home idle subtitle) | "What should Vance handle? Vance is yours." → **"What should Vance take on? Research, browser work, drafting, planning, automation — Vance handles the steps and asks before anything risky."** |
| `WorkspaceView.tsx:14-20` & `:643` (default Agent role) | role: "General" → **role: "Lead agent"** |
| `ThinkingStream.tsx:31` (Vance lane role) | `role: "Assistant"` → **`role: "Lead"`** |
| `SettingsView.tsx:180` (personalization row) | label "Assistant name" / hint "What Vance calls itself in greetings." → label **"Agent name"** / hint **"What Vance calls itself when it greets you."** |
| `SimpleModeView.tsx:503` (personalize blurb) | "Vance reads these to personalize how it helps." → **"Vance reads these to work the way you do — your context, your voice, your preferences."** |
| `SettingsView.tsx:314` (Privacy body) | "Your conversations and agents are stored locally. Telemetry is opt-in. Vance never sells your data." → **"Your work, memory, and agents stay on this device. Telemetry is opt-in, and Vance never sells your data."** |
| `Sidebar.tsx:604` (account sub-text) | "{online} · safe mode" → **"{online} · approvals on"** |
| `SettingsView.tsx:268` (Power autonomy hint) | "Most autonomous. Risky." → **"Most autonomous. High-risk steps still ask first."** |
| `SettingsView.tsx:265-267` (other autonomy hints — optional polish) | "Run low-risk; ask for risky." → **"Runs safe steps; asks before anything risky."** · "Most tasks auto; flag high-risk." → **"Runs most work on its own; pauses for high-risk steps."** |
| `SearchModal.tsx:212` (placeholder) | "Search chats, agents, tasks, settings…" → **"Search conversations, agents, work, settings…"** |
| `useSettings.ts:39` (Opus model desc — soften buzzword) | "Maximum capability" → **"Deepest reasoning for hard work"** |
| `useSettings.ts:35` (o3 desc) | "Advanced reasoning" → **"Strong step-by-step reasoning"** |

---

## 3. Terminology standardization

Synonyms found in code → preferred standard term:

| Found in code (avoid) | Standardize to | Locations |
|---|---|---|
| "workspace" (positioning) | **Personal AI Agent Work OS** | `SettingsView.tsx:652` |
| "Assistant" / "assistant" (role/label) | **Agent** / **Lead agent** | `ThinkingStream.tsx:31`; `SettingsView.tsx:180` |
| "General" (Vance role) | **Lead agent** | `WorkspaceView.tsx:18,643` |
| "chats" / "chat" (when meaning work history) | **Conversations** | `SearchModal.tsx:212,108`; placeholder copy |
| "tasks" (user-facing, as a nav noun) | **Work** (nav already says "Work" — keep `TasksView` header "Work"); use **task** lowercase for an individual run | consistent already in `Sidebar.tsx:40` / `TasksView.tsx:49` — keep |
| "safe mode" (undefined jargon) | **Approvals on** | `Sidebar.tsx:604` |
| "AI team" | **your agents** / **agent team** | `SettingsView.tsx:652` |

Already-correct, keep as anchors: **Work** (nav + TasksView), **Memory** (`MemoryInboxView`), **Trust** (`TrustCenterView`), **Approvals** (`ApprovalCenterView`), **Receipt** (`TasksView` receipt panel), **Personalization** (Settings tab), **Your team** (`AgentsView:77`).

---

## 4. Claims removed / softened

These strings are **already honest** and should be *preserved* — listed here so a copy pass doesn't accidentally strip the constraints that make Vance trustworthy:

- **Payments hard-blocked** — keep verbatim: `TrustCenterView.tsx:110-111` "Vance has no payment path." · `SimpleModeView.tsx:278` "payments are blocked" · `TasksView.tsx:143` "Blocked — Vance has no payment path." · `ApprovalCenterView.tsx:136` "Spending approvals coming in a later release." Do **not** soften these into "payments coming soon" as a feature tease.
- **Draft-first / never sends** — keep: `SimpleModeView.tsx:123` "Vance writes a draft — never sends." · `TasksView.tsx:244` "Review and send it yourself — Vance never sends on its own." · `TasksView.tsx:234` "NOT SENT" badge.
- **Approve-everything memory** — keep: `MemoryInboxView.tsx:172-173` "You approve every memory… nothing is saved without you."
- **Setup honesty** — keep: `SimpleModeView.tsx:62-63` "Some setup needed", per-card "SETUP" badge, `TrustCenterView` "Needs setup / Action needed." Do not imply everything is live.
- **"BLOCKED" skill badge** (`SimpleModeView.tsx:353`) — keep; it's honest about gated capabilities.

Mild **overclaim softened** (handled in §2): model descriptions "Maximum capability" → "Deepest reasoning for hard work"; "Advanced reasoning" → "Strong step-by-step reasoning." No invented capabilities anywhere in the rewrites.

One **phrasing risk to watch:** `AgentsView.tsx` Operator template lists "Spotify, Notion, Epic, Office" (`types/agents.ts:155`). If any of those integrations aren't actually wired, this names specific products as if supported — recommend generalizing to "opens and controls your desktop apps" unless those are real. (Flagged, not rewritten — verify against backend before changing.)

---

## 5. About page direction (concrete rewrite)

Replace the `AboutTab` body (`SettingsView.tsx:645-660`) with a structured About that explains what Vance is, the problem, how it differs from a chatbot, how autonomy + approvals work, who it's for, the three modes, and why trust/receipts/memory/personalization matter. Paste-ready copy (the component renders these as title + paragraphs; keep the existing `H1`/`Card`/type styles):

**Title:** Vance

**Lead (one sentence):**
> Vance is your personal AI agent work OS — one accessible app where AI agents plan, run, and automate real work across your computer, with you in control.

**The problem it solves:**
> Most AI tools answer questions and stop. The work — opening the browser, drafting the email, comparing the options, scheduling the follow-up, remembering what you decided — still lands on you. Vance closes that gap: you describe the outcome, and Vance does the steps.

**How it's different from a chatbot:**
> A chatbot replies. Vance acts. It runs browser and tool work, drafts and prepares actions, breaks big goals into steps, and keeps track across sessions — then shows you exactly what it did. Every run produces a receipt, so nothing is a black box.

**How autonomy + approvals work:**
> You choose how much Vance does on its own. It runs safe, reversible steps freely and pauses for anything risky to ask first. It works draft-first — it prepares emails, plans, and actions for your review and never sends or commits on its own. Payments are hard-blocked: Vance has no payment path. You can trust specific safe actions on specific sites so it stops asking for those, and revoke that trust any time.

**Who it's for:**
> Anyone who wants their computer to carry more of the load — everyday tasks and research, browser work, drafting and planning, scheduling, business and developer workflows, and longer multi-step jobs. Vance is built to feel capable for power users and approachable for everyone else.

**The three modes:**
> **Simple** — a clean launcher of what Vance can do right now, with plain results and honest "needs setup" hints. **Dev** — the same Vance with the machinery exposed: routing, tools, diagnostics, and technical receipts. **Your Own** — make it yours, tuning autonomy, personalization, and detail to exactly how you work.

**Why trust, receipts, memory, and personalization matter:**
> Trust shows what Vance is allowed to do, and what it has done. Receipts prove each run — what happened, the evidence, any draft (never sent). Memory is yours: Vance only remembers what you approve, and surfaces it openly, never silently. Personalization teaches Vance your context, voice, and preferences so it works the way you do. Your work, memory, and agents stay on this device.

**Footer tag (keep):** `v3 · beta`

---

## 6. Standardized language system (reusable)

**Hero line (primary):**
> Vance is yours.

**One-liner (the canonical product sentence — use in About lead, Auth sub-hero, store copy):**
> Your personal AI agent work OS — it plans, runs, and automates real work across your computer, with you in control.

**Short one-liner (tight slots):**
> The personal AI agent work OS that does the work, not just the talking.

**Home idle subtitle:**
> What should Vance take on? Research, browser work, drafting, planning, automation — Vance handles the steps and asks before anything risky.

**Trust positioning (keep, already strong):**
> Vance handles the work. You approve the risk.

**Mode taglines:**
- **Simple** — "Everything Vance can do, ready to run."
- **Dev** — "The same Vance, with the machinery in view."
- **Your Own** — "Tuned to exactly how you work."

**Eight theme descriptions (rewritten — artistic, premium, honest; no color/visual-style claims as the *whole* idea):**

| Theme | Old | New |
|---|---|---|
| Vance | "The blank canvas." | **"Clarity, nothing in the way."** |
| Night | "For evening work." | **"Quiet hours, full focus."** |
| Library | "For deep focus." | **"Settle in for the long read."** |
| Garden | "Calm and organic." | **"Calm, growing, unhurried."** |
| Studio | "For maker mode." | **"Built for making things."** |
| Flower | "Soft and curious." | **"Soft, open, a little curious."** |
| Cosmic | "Deep space focus." | **"Wide-open, deep-focus dark."** |
| Warm | "Late afternoon glow." | **"The easy light of late afternoon."** |

> Theme strings live in two places that must stay in sync: `src/lib/themes/presets.ts:168-175` (canonical `THEMES[]`) and the hard-coded `cardDesc` strings in `SettingsView.tsx:707-833` (`ThemeCard*` components). Update both.

---

## File reference index (every positioning-bearing string)

- `src/components/views/SettingsView.tsx` — About 650-655, Privacy 314, autonomy modes 265-268, personalization 180, theme card descs 707/724/741/757/777/798/816/833.
- `src/components/views/AuthScreen.tsx` — hero 45, sub-hero 48, "Check your inbox" 53.
- `src/components/views/WorkspaceView.tsx` — idle subtitle 228-230, default Agent id/role 14-20 & 643, base placeholders 472-480, quick actions 290-298.
- `src/components/views/SimpleModeView.tsx` — header 75-80, action card descs 88-163, orchestrator 213-218, scheduled jobs 269-278, skills 339-343, find work 410-414, personalize 499-509.
- `src/components/views/TrustCenterView.tsx` — H1 96-101, section meta 34-39, glance notes 110-115.
- `src/components/views/MemoryInboxView.tsx` — H1 168-173, recall line 67-74, provenance 38-47.
- `src/components/views/TasksView.tsx` — H1 49-52, verdict words 139-144, draft note 244.
- `src/components/views/ApprovalCenterView.tsx` — empty state 214-217, trust promote 149-151, footer 136.
- `src/components/views/AgentsView.tsx` — H1 77, empty states 104-106 / 733-738, template descs via `types/agents.ts`.
- `src/components/sidebar/Sidebar.tsx` — nav labels 37-43, account sub-text 604.
- `src/components/search/SearchModal.tsx` — placeholder 212, "Recent conversation" 102.
- `src/components/ui/ModeSwitch.tsx` + `src/hooks/useVanceMode.ts:21-25` — mode labels.
- `src/components/vance/ThinkingStream.tsx` — agent roles 30-37, phase labels 56-61.
- `src/components/vance/PermissionEnvelopeModal.tsx` — approval/memory/external mode labels 27-43, refusal default 441.
- `src/lib/themes/presets.ts:168-175` — canonical theme names + descriptions.
- `src/hooks/useSettings.ts:26-40` — provider + model descriptions.
- `src/types/agents.ts:103-344` — 10 agent template descriptions; `src/App.tsx:49-55` — 5 named persona descriptions.
