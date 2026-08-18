# Vance — Final Information Architecture Review

**Date:** 2026-06-03 · **Scope:** ghost-desktop navigation + secondary views. Decisions are by **user value**, not "it already exists."

## Per-page decision

| Page (view) | Decision | Where it lives now |
|---|---|---|
| **Home** (chat workspace) | **KEEP** — the product. The single universal experience. | primary nav (all modes) |
| **Simple** (`SimpleModeView` launcher) | **MERGE into Home** as a *page* — remove the separate "Simple" tab. The chat Home *is* the simple experience; a second "simple" page was the confusion. | tab removed; component still routable, folded conceptually into Home (full content-merge = follow-up) |
| **Work / Tasks** (activity + receipts) | **KEEP, mode-renamed** — "Activity" in Simple, "Work" in Dev/Your Own. It's the ledger of what Vance did + receipts. | primary nav (all modes) |
| **Memory** | **HIDE BY MODE** — a personal context area, too technical for Simple. Shown in Dev/Your Own; in Simple it's reached via **Personalize** (Settings → Personalization holds theme + agent name + profile). | nav in Dev/Your Own; folded into Personalize for Simple |
| **Trust** | **KEEP + grow** — the home for readiness, approvals (contextual), permissions, and now **privacy/local-model** status. One place to answer "what is Vance allowed to do, and what did it do." | primary nav (all modes) |
| **Agents** | **HIDE BY MODE** — power-user surface. Dev/Your Own nav; account popover otherwise. | nav in Dev/Your Own + popover |
| **Approvals** | **CONTEXTUAL** (unchanged) — appears only when something is pending. | contextual nav row |
| **Founder** | **MOVE out of primary nav** → account popover (founder accounts only). Its product value belongs in **Settings → About**. | popover (gated) |
| **Settings** | **PROMOTE into primary nav** (all modes) — it was only in the popover; it's a primary destination. | primary nav (all modes) |
| **Automations** (Your Own) | **DEFERRED** — no standalone view yet (scheduler lives in panels). Not shipping an empty/duplicate tab (violates the anti-bloat rule). Flagged as the next IA build. | not added |

## Final navigation per mode

- **Simple** → Home · Activity · Personalize · Trust · Settings
- **Dev** → Home · Work · Agents · Memory · Trust · Settings
- **Your Own** → Home · Work · Agents · Memory · Trust · Settings *(+ Automations, deferred)*

Plus, in every mode: **Approvals** appears contextually; **Search** is the header icon (⌘K); **Founder** (if applicable) + **Connections** + **Get help** live in the account popover.

## Reasoning

1. **Smallest useful nav.** Simple drops to 5 calm destinations; the dev surfaces (Memory, Agents) only appear when a user has opted into Dev/Your Own — normal users never see the clutter.
2. **One simple experience.** A separate "Simple" tab next to "Home" implied two front doors. Home (chat) is the front door; Simple-mode users get a simpler *Home*, not a second page.
3. **Trust as the safety hub.** Readiness + approvals + permissions + privacy belong together — "what Vance can do and what it did."
4. **Founder isn't a product surface.** It's an internal dashboard; it has no place in primary nav. About carries the real product story.
5. **Mode-aware, driven by the real mode.** `buildNav(mode, …)` reads `useVanceMode().mode` (override ?? backend `vance_mode` ?? simple), so the nav follows the authoritative density.

## Page-quality bar (applies to every kept page)

Each kept page already has a readable title, a concise explanation, a primary action, finished empty/loading/error states, and mode-aware detail (Simple hides technical content; Dev/Your Own reveal it) from the P14–P16 work. This sprint adds the privacy surfaces to Trust/Settings and removes the Simple-tab redundancy. Remaining per-view polish (deeper Home+Simple content-merge, a real Automations view) is flagged P1 — not faked as done.
