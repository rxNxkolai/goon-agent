# Boo Polish + Living Icons (Design)

**Date:** 2026-06-05
**Status:** Approved direction, pre-implementation
**Builds on:** `2026-06-05-vance-boo-mascot-atmospheres` (Boo + scenes already shipped to `main`). This pass fixes the *art quality* and *placement*, and adds an icon micro-interaction layer.
**App:** `ghost-ai/ghost-desktop`. Branch: `claude/vance-boo-polish`.

---

## 1. Problems (owner-reported) & Goal

The Boo system works but the **art reads as crude**: (1) the beach chair doesn't look like a beach chair, (2) Boo is placed at seemingly random spots per theme, (3) Boo's face/"smile" is weird, (4) most props don't look good. Root cause (confirmed by audit): **no shared visual system** — the ghost is filled with hairline strokes while each prop is an ad-hoc bundle of lines/rects with stroke widths ranging 0.9–3.5px, no shared grid, no consistent radius, mixed fill-vs-stroke, and Boo is mounted at jittered center-screen percentages with no rule.

**Goal:** Make Boo + his props look intentional and premium through a shared system, fix the face, anchor placement consistently, and add a tasteful "living icons" micro-interaction layer. Asset research conclusion: keep Boo custom; source props **hybrid** (custom-on-system + Phosphor MIT); do **not** mix a filled ghost with raw line-icons.

### Success criteria
1. Boo's face reads as friendly (real smile, not the brand-V chevron); eyes feel alive (catch-lights).
2. All 6 props share ONE visual language and each reads instantly (esp. the beach chair).
3. Boo lives in ONE consistent on-screen "habitat" across all 9 themes (fixed px, never colliding with sidebar/composer/right-rail).
4. Props tint per theme via `currentColor`; Phosphor used where it's cleaner, unified to the same system.
5. Key app icons gain unique, GPU-cheap, reduced-motion-safe hover/active micro-animations; Phosphor adopted for Boo props + a few hero/empty-state spots (Tabler stays the app base — NO app-wide migration).
6. Build green (`tsc -b && vite build`), lint ≤ baseline, all themes screenshot-verified.

### Non-goals
- No app-wide Tabler→Phosphor migration (explicitly out of scope; too risky).
- No change to Boo's behavior (scheduler, discovery, reactions, reduced-motion) — only art + placement.
- No new raster/Lottie assets — inline SVG only.

---

## 2. Dependency
Add **`@phosphor-icons/react`** (MIT, offline-safe, bundled — no CDN). Used for: Boo props (where cleaner) + select hero/empty-state icons. Retain its license text in a `THIRD_PARTY`/source note.

---

## 3. Phase 1 — Boo character (`src/components/themes/boo/Boo.tsx`)

Redraw on a clean `viewBox="0 0 56 68"` (drop the current 62×74 mismatch). Keep the gaze-tracking `<g transform={translate(gaze)}>` wrapper, tint via `var(--boo-tint, var(--accent))`, and all existing props/phases.

- **Body:** rounder dome, softer/wider/shallower tail scallops (~3px deep, not ~7px sawtooth). Reference silhouette path in the implementation plan.
- **Eyes:** `r=4` (was 3), spacing **12px** (cx 22 / 34, was 16 apart), `cy≈30`, fill `#1a1622`, **+ white catch-light** per eye (`r≈1.3`, offset up-left, opacity .9). Highest-leverage cuteness add.
- **Mouth — REAL smile (the headline face fix):** `<path d="M24 38 Q28 42 32 38" fill="none" stroke="#1a1622" stroke-width="2" stroke-linecap="round"/>` — a gentle upward arc. Optional faint theme-tinted cheeks (`r≈2.5`, opacity .25) for warmth.
- **V emblem → belly crest:** keep the brand V but move it low on the body (`M23 50 L28 56 L33 50`, round join, opacity ~.45) rendered in a **tint-darkened** tone (`color-mix(in srgb, var(--boo-tint) 70%, #000)`) so it's a subtle marking, not a black scribble on the face. Occlusion by held props is acceptable.
- **Outline & shadow:** replace the dark `rgba(20,16,28,0.18)` body stroke with a **tint-derived** stroke (`color-mix(in srgb, var(--boo-tint) 78%, #000)`, width 1) — or drop the stroke and rely on shadow. Soften the shadow to a two-part contact shadow: `drop-shadow(0 2px 3px rgba(0,0,0,0.14)) drop-shadow(0 5px 10px rgba(0,0,0,0.10))`. Optional subtle inner top-light sheen.

---

## 4. Phase 1 — Placement habitat (all 9 `*Personality.tsx`)

Replace the jittered per-theme percentages with ONE rule:

- **Standing themes (8):** `style={{ right: 28, bottom: 96, pointerEvents: "auto" }}` — lower-right corner, above the composer, clear of the 220px sidebar and any right rail. **Fixed px, not %** (stable across window sizes). Drop Warm's one-off `rotate(8deg)`.
- **Vance (peek):** `style={{ right: 40, bottom: -26, pointerEvents: "auto" }}` — peeks up from that same corner (keeps the snooping gag, conforms to the habitat).
- **Re-base reaction offsets:** each scene's reaction elements (UFO, catch-streak, startler fish, burst bubbles, sneeze petals, "shh", petal-bonk, poof ring, "!") are currently `calc(<old-per-theme-%> + offset)`. Re-base every one to the new shared anchor so they spawn relative to Boo's new home.
- Per-theme flavor now lives ONLY in the prop + gag, not in a coordinate.

---

## 5. Phase 1 — Props: one shared system (`src/components/themes/boo/booProps.tsx`)

**Shared language (every prop, regardless of custom or Phosphor-sourced):**
- One grid: author on `0 0 24 24`; size each prop to ~50–75% of Boo's body height.
- One stroke weight: **2** (outlines) / **1** (interior detail). No other widths.
- `stroke-linecap="round"` + `stroke-linejoin="round"` everywhere; rounded corners `rx ≥ 2`.
- **Model:** filled silhouette + thin tint-dark outline + 1–2 interior accent lines. ≤6 paths.
- **Color:** `currentColor` for the object (wrapper sets `color: var(--boo-tint)`); a single shared cream token (`#EFE7D8`) only for genuine "paper/glass" surfaces (book pages, sketch pad, telescope lens, chair fabric highlight). One white spec highlight allowed for glass/metal.
- **Anchor slots (relative to Boo's 56×68 box):** HELD-LEFT (`left 6–8 / bottom 8–12` → Book, SketchPad), HELD-RIGHT (`right -24…-30 / bottom 4–8` → WateringCan, Telescope), WORN (`top 13–16, centered` → Shades), BEHIND/UNDER (`zIndex:-1` → BeachChair).
- Give props the same (lighter) shadow token as Boo so they share space.

**Per-prop direction (sourcing in the plan — Phosphor where it reads cleaner, custom otherwise):**
- **BeachChair (custom — the headline fix):** a reclined **striped lounger on an A-frame** — seat as a filled reclined plane (not lines) + short back-rest + 3–4 stripes (cream bands) + X-cross front leg + angled back leg. Sits BEHIND Boo. Must read at a glance.
- **Telescope:** tapered filled tube on a clean A-frame tripod + cream lens + white spec (Phosphor `telescope` is a good base).
- **Shades:** two rounded wayfarer lenses (dark cool fill, not raw accent) + bridge + diagonal glint; arms hug the body.
- **Book:** two symmetric page leaves + soft center crease + 2 even text lines/page (cream pages).
- **WateringCan:** rounded canister + upward spout flaring into a **rose/sprinkler head** (not a stick) + closed handle arc + optional droplets (Phosphor base ok).
- **SketchPad:** rounded pad + rounded clip + a loose doodle squiggle (not ruled lines).

---

## 6. Phase 2 — Living icons

- **Animate key icons (existing Tabler base):** add unique, tasteful hover/active micro-animations to the high-touch icons — sidebar nav (Home, Activity/Trust, Personalize, Settings gear), search lens, the composer send-arrow, attach/mic. Each gets a *characterful* motion (e.g. Settings gear quarter-turns on hover, send-arrow lifts on hover + springs on click, search lens nudges, Home roof settles). GPU-only (`transform`/`opacity`), short premium easing, **`prefers-reduced-motion` safe**, no layout shift. Implement as a small reusable wrapper/util + targeted CSS so it's DRY, not per-icon hacks.
- **Phosphor for hero/empty-state spots:** where the app shows large feature/empty-state icons (and the Boo props), use Phosphor (Fill/Duotone) for a richer look. Keep Tabler everywhere else.
- Scope guard: do NOT swap Tabler across the app; touch only the enumerated high-touch icons + hero/empty spots.

---

## 7. Rollout order
**P0 — Foundation:** add `@phosphor-icons/react`; redraw `Boo.tsx` (face/eyes/smile/V/outline/shadow); establish the shared prop-system tokens/helpers in `booProps.tsx`.
**P1 — Props:** redraw/adopt all 6 props to the system (BeachChair first — the worst).
**P2 — Placement:** re-anchor all 9 personalities to the habitat + re-base reaction offsets.
**P3 — Living icons:** the micro-animation layer + Phosphor hero/empty spots.
**P4 — Verify:** build green, lint ≤ baseline, `BOO_FORCE` screenshot pass over all 9 (face + each prop + placement), reduced-motion, switch-leak; set `BOO_FORCE=false`.

## 8. Verification model
No test framework — `npm run build` (tsc) + `npm run lint` (≤ baseline 59 errors / 11 warnings) + `npm run screenshot`. Boo art/placement verified by `BOO_FORCE=true` screenshots (then reset to false before final commit). Strict `react-hooks` lint rules still apply (no setState-in-effect, no ref/`Date.now`/`Math.random` in render).

## 9. Risks
- **Phosphor bundle size** — import only the specific icons used (tree-shake), not the whole set.
- **currentColor refactor regressions** — props that previously hardcoded fills must set `color` on the wrapper; verify each tints correctly per theme.
- **Reaction-offset re-basing** — easy to miss one; screenshot each theme's reaction.
- **Icon animation scope creep** — enumerate the exact icons; don't animate everything.
