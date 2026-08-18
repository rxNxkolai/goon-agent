# Vance — Boo the Mascot + Artistic Theme Atmospheres (Design)

**Date:** 2026-06-05
**Status:** Approved direction, pre-implementation
**Builds on:** `2026-06-04-vance-theme-redesign` (palettes, materials, gallery — already shipped to main). This is the **atmosphere/character** pass.
**App:** `ghost-ai/ghost-desktop` (Electron + React + TS + Vite). Branch: `claude/vance-app-finish` (or a fresh branch off it).

---

## 1. Problem & Goal

The 9 themes got premium palettes/materials, but their ambient layers are still **cheap particle systems** (drifting dots, specks, petals, gradient rays) that read as "vibecoded." 

**Goal:** Replace them with **authored, artistic, animated scenes**, and introduce **Boo** — a recurring ghost mascot who appears as a rare, funny, interactive easter egg doing a theme-fitting activity. The bar is **premium, characterful, and delightful** — never emoji, never linear particle drift.

### Success criteria
1. Every theme's atmosphere is hand-authored SVG scene art with designed motion (premium easing, idle loops), not a particle dump.
2. **Boo** exists as one shared, reusable character that renders tinted per theme, carries the brand **V**, and is posable with props.
3. Boo is a **rare easter-egg visitor** (long-idle / low-probability), not always on screen; hangs out ~10s, then drifts off.
4. Boo is **interactive + funny**: follows the cursor with his eyes; clicking him triggers a theme-specific comedic reaction (~0.8–1.2s spring), then he returns to idle.
5. **Discovery is persisted** per theme (`localStorage`) → a meta "Found Boo: N/9" easter egg.
6. **Reduced-motion**: scenes quiet to a tasteful static state; Boo does not animate/appear (or appears static, non-interactive). No functionality lost.
7. **Performance**: one rAF per active scene, element caps, pause when window blurred; no timer/listener leaks on theme switch (the `key` remount already guards this).
8. Build stays green (`tsc -b && vite build`), lint ≤ baseline.

### Non-goals
- No raster art / external image assets (all vector SVG, inline).
- No new animation library dependency unless trivially justified — use CSS keyframes + rAF (the existing personality pattern) with carefully designed cubic-bezier easing.
- Not touching palettes/materials/gallery (done in the prior pass).

---

## 2. Architecture

### 2.1 Shared `Boo` system (new)
- **`src/components/themes/boo/Boo.tsx`** — the character. Renders the ghost SVG (soft wisp body, two eyes, faint V emblem). Props: `tint` (defaults to `currentColor`/theme vars), `pose`/`activity` (per-theme), `reduceMotion`. Eyes track a passed pointer position. Exposes idle-float + a `react()` trigger for the comedic beat.
- **`src/components/themes/boo/useBooVisit.ts`** — the easter-egg scheduler hook. Decides when Boo appears (long-idle threshold + low random chance, deterministic-friendly), how long he stays (~10s), and handles fade/drift in+out. Returns `{ visible, phase, pointer, onClick }`. Disabled under reduced-motion. Persists discovery to `localStorage` key `vance:boo-found:<themeId>`.
- **`src/components/themes/boo/booProps.tsx`** — small authored SVG props (telescope, book, watering can, beach chair, sunglasses, sketch pad, etc.), each a tiny tintable component.
- **`src/components/themes/boo/reactions.ts`** — per-theme reaction descriptor (which comedic beat + any extra elements like UFO/fish/sneeze petals).

Boo's click target opts into `pointer-events: auto` on an otherwise `pointer-events: none` overlay (existing pattern). The scene overlay stays `pointer-events: none` except Boo's hit area.

### 2.2 Per-theme scenes
Each `src/components/themes/personalities/<Theme>Personality.tsx` is upgraded from particles to an **authored scene** (always-on Layer 1) and mounts Boo (Layer 2, via `useBooVisit`). Shared scene helpers (god-rays, bubbles, constellation draw, etc.) may live in `src/components/themes/scenes/` if reused; otherwise inline per personality. Keep each file < 500 lines (split a scene's static SVG data into a sibling `<Theme>.scene.ts` if needed).

### 2.3 Discovery surface (small)
A subtle "Found Boo N/9" indicator in Settings → Personalization (under the gallery) or as a tooltip — reads the `localStorage` flags. Lightweight; optional polish.

---

## 3. Boo — character & behavior spec

- **Form:** soft monochrome ghost wisp (rounded dome, gently scalloped tail), two expressive eyes, a faint **V** emblem on the body. Tints to each theme's ink/accent via CSS vars. Premium-minimal line/shape quality.
- **Idle:** gentle float loop (bob + micro-rotate, premium ease), doing the theme activity. Small comedic life even without interaction (e.g., a "Z" when napping).
- **Awareness:** when present, eyes/lean track the cursor.
- **Cadence (rare):** appears on **long idle** (e.g. ~60–90s no interaction) OR a low per-interval probability; stays ~10s; drifts/fades off. Tunable constants. At most one Boo on screen.
- **Interaction:** clicking Boo fires the theme's comedic **reaction** (~0.8–1.2s spring), then returns to idle. Hit area is generous but only on Boo.
- **Discovery:** first appearance per theme sets `vance:boo-found:<themeId>`. Meta count surfaced as "Found Boo N/9".
- **Reduced-motion:** `useBooVisit` returns `visible:false` (or a single static, non-interactive Boo). No reactions.

---

## 4. The 9 scenes (atmosphere + Boo activity + comedic click)

| Theme | Atmosphere (Layer 1, always-on, authored) | Boo idle (Layer 2) | Click reaction (humor) |
|---|---|---|---|
| **vance** | Near-empty (its identity): faint grain + the one breathing V-mark. | Peeks from a screen edge, snooping at the blank canvas. | **Caught!** freezes embarrassed, *poofs* away fast. |
| **night** | Authored constellation sky: varied star glow/twinkle, soft drifting Milky-Way band, shooting star w/ real tail. | Stargazes, hands behind head; a star brightens near him. | Tries to **catch a shooting star**, whiffs, shrugs, resumes. |
| **cosmic** | Layered morphing nebula, parallax star depth, self-drawing constellations, rare comet. | Peers through a **telescope**. | **Eye bonks the eyepiece** huge; a tiny **UFO** blips by and waves. |
| **ocean** | Surface caustics, gentle current, god-rays, slow school of tiny fish silhouettes, rising bubbles. | Drifts by like a diver, bubble trail. | A **fish spooks him** → puffs up, spins, bubble flurry, re-drifts. |
| **library** | Warm lamp-glow, dust motes in the beam, soft shelf silhouette, after-dark warming. | Curls up **reading a book** by the lamp, turns a page. | Annoyed **"shhh!"**, hides behind the book, peeks back. |
| **garden** | Living corner: a sprout that slowly grows, leaves swaying in a breeze, a butterfly silhouette crossing. | **Waters the sprout** with a tiny can. | Sprout **blooms in his face** → big **sneeze**, petals scatter, resumes. |
| **studio** | Drafting desk: visible blueprint grid, a technical line that draws itself then erases, coral marks. | **Sketches** at a tiny desk. | Proudly flips the pad — a **doodle of the V** — then bashfully hides it. |
| **flower** | Tumbling petals with real arcs, a corner flower that slowly blooms open/closed. | Curiously **plays with a petal**. | Gets **bonked/tangled** by a petal, shakes it off, giggles, resumes. |
| **warm** | Strengthened golden god-rays, slow dust in light, long warm shadows, time-of-day warming. | **Tans in a beach chair**, shades on. | **Jumps up sunburnt** (flash pink, "ow!"), fans himself, flops back. |

Each scene keeps its existing best bits where they already work (e.g. cosmic's self-drawing constellations, night's shooting star) but re-authored to read as art, not dots.

---

## 5. Quality / technical bar
- **All SVG, inline, tintable** (currentColor / CSS vars) — crisp at any DPI, themeable.
- **Designed motion:** premium cubic-bezier easing, real idle loops, choreographed entrances/exits, spring-y comedic beats. No linear drift, no emoji.
- **Perf:** one rAF per active scene; cap moving elements; pause animation when `document.hidden`/window blurred; reduced-motion guards everywhere; clean up all timers/listeners on unmount (verified — `key` remount already isolates per theme).
- **Accessibility:** scenes are `aria-hidden`; Boo's clickable area is decorative (no critical function behind it) and gone under reduced-motion.

---

## 6. Rollout order
**Phase 0 — Boo foundation:** `Boo.tsx` (character + eye-tracking + idle + `react()`), `useBooVisit.ts` (scheduler + discovery + reduced-motion), `booProps.tsx`, `reactions.ts`. Mount a test Boo in one theme to validate appear/click/leave end-to-end.
**Phase 1 — Scenes + Boo, theme by theme** (highest-impact first): `cosmic → night → ocean → warm → library → garden → studio → flower → vance`. Each: author the Layer-1 scene, wire Boo's activity + props + comedic reaction, verify reduced-motion + cleanup + screenshot.
**Phase 2 — Discovery surface** ("Found Boo N/9") + final polish.
**Phase 3 — Verification:** build green, screenshot each theme (idle scene + a triggered Boo), reduced-motion pass, switch-leak check.

## 7. Verification model
No test framework (per prior pass) — `npm run build` (tsc) + `npm run lint` (≤ baseline) + `npm run screenshot` are the gates. Boo's interactive/comedic beats verified by manual click in `npm run dev` + a screenshot mid-reaction where feasible.

## 8. Risks
- **Art quality variance across 9 scenes** → author a shared visual language (line weight, corner softness, motion easing tokens) up front in Phase 0; reuse helpers.
- **Perf with 9 animated SVG scenes** → only the active theme's scene mounts; rAF-capped; pause when hidden.
- **Scope (9 illustrated interactive scenes is large)** → Phase 0 foundation must land first; each theme is an independent, reviewable unit; Boo logic is shared (built once).
- **Cuteness vs premium balance** → keep Boo minimal/elegant; humor in *motion/timing*, not loud graphics.
