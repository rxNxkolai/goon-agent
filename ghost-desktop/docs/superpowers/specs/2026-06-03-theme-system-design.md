# Vance — Theme System Design Decision

**Date:** 2026-06-03 · **Status:** Decided + implemented (this sprint). · **Scope:** ghost-desktop.

Companion to `2026-06-03-theme-system-research.md` (inspiration),
`2026-06-03-theme-and-view-audit.md` (current-state audit), and
`2026-06-03-product-copy-audit.md` (copy). This records the three directions
considered and the chosen system.

---

## The three directions

### Direction A — Editorial Vance
Warm monochrome, restrained glass, paper/light depth, quiet motion, minimal
artistic background. **Tokens:** today's per-theme palette. **Background:** near-none.
**Glass:** light, on overlays only. **Motion:** stillness-first. **Risk:** under-delivers
on the explicit "themes feel like worlds / need easter eggs / more depth" ask. **Fit:**
true to brand but answers the brief weakly.

### Direction B — Atmospheric Vance
Environment-inspired backgrounds, stronger glass, more immersive depth, subtle
ambient motion, artistic-but-readable. **Background:** a real per-theme atmosphere.
**Glass:** stronger, per-theme tint. **Motion:** ambient loops, gated. **Risk:** can tip
into noisy/gimmicky if backgrounds compete with content. **Fit:** strong — answers the
brief if restraint holds.

### Direction C — Personal Worlds
Every theme is a distinct visual world with a unique background, unique interaction
behavior, and a unique easter egg, **over a constant, readable Vance information
architecture** (same layout, spacing, typography scale). **Risk:** highest effort;
inconsistency/perf risk across eight worlds. **Fit:** directly answers "each theme feels
intentionally designed... unique easter eggs."

## Decision: **C, executed with B's material discipline and A's restraint.**

- **C gives the soul:** each theme owns an atmosphere + one signature easter egg
  (`THEME_META` + the 8 personality overlays). This is what makes a theme a *place*.
- **B gives the material:** one shared liquid-glass system with **per-theme tint**,
  layered specular rim, stronger blur on elevated surfaces, accessibility fallbacks.
- **A gives the guardrails:** monochrome-per-theme (no neon, no rainbow, no AI
  gradient); IA/typography/spacing are **constant** across themes; ambient opacity stays
  low (≤ ~0.12); everything is gated behind `prefers-reduced-motion` and
  `prefers-reduced-transparency`.

Rejected from research: Aceternity's proprietary source (license), all neon/glossy
"AI gradient" looks, heavy WebGL backgrounds (perf + cheap feel). Adopted: MIT-only
adaptation (React Bits / Magic UI / motion-primitives / Uiverse as *ideas*, not pasted
code), Apple "liquid glass" cues (catch-light rim, blur+saturate, depth via layered
inset shadow), pointer-parallax and cursor-response used sparingly as easter eggs.

## System shape (as built)

| Layer | Where | What it defines |
|---|---|---|
| Color tokens | `lib/themes/presets.ts` `ThemeTokens` | bg/ink/border/accent/approval/fonts (unchanged) |
| **Metadata** | `lib/themes/presets.ts` `THEME_META` | concept · atmosphere · motion temperament · easter egg · motion-sensitivity |
| Material | `index.css` glass vars + `.v-glass*` | per-theme glass tint, specular rim, blur, fallbacks |
| Motion primitives | `index.css` (`v-rise/breath/shimmer/lane-in/...`) | shared, reduced-motion-guarded |
| **Atmosphere + egg** | `components/themes/personalities/*` | per-theme background world + one hidden interaction |
| Egg helpers | `components/themes/useThemeEasterEgg.ts` | pointer / multi-click / transient-flourish, all auto-cleaned |
| Gallery | `SettingsView` `ThemeWorldNote` + cards | describes the environment, renders on glass, shows the hidden detail |
| Identity | `components/ui/VMark.tsx` + `public/brand/*` | the geometric V-mark, font-independent |

## Accessibility contract (non-negotiable)

1. `prefers-reduced-motion` → still, low-opacity atmosphere; no pointer/auto motion; no
   auto-triggered eggs.
2. `prefers-reduced-transparency` → opaque glass.
3. Overlays are `pointer-events:none`; egg listeners live on `window` and never block UI.
4. Particle counts capped; transform/opacity-only; every rAF/timer/listener disposed on
   theme switch (the dispatcher remounts per theme).

## The one open product decision

The 7 non-Vance themes remain **dev-gated** (`import.meta.env.DEV`) under the prior
"ships monochrome-only" doctrine. Everything above makes them production-ready. Shipping
them to all users is a **one-line flag flip** in `SettingsView` Personalization — left as
a deliberate brand call, not flipped silently in this sprint. See report §11.
