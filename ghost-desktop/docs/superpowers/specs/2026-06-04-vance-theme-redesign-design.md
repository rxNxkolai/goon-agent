# Vance Theme System — Full Redesign (9 themes + new picker)

**Date:** 2026-06-04
**Status:** Approved direction, pre-implementation
**Scope:** Full override of the Vance desktop app theme system. All themes redesigned to premium quality, a 9th theme (Deep Ocean) added, the theme-selecting UI rebuilt, and all themes un-gated to ship.
**App:** `ghost-ai/ghost-desktop` (Electron + React + Vite). Repo branch `claude/vance-app-finish`.

---

## 1. Goal

Take the themes from "cheap, samey, vibecoded, out of place" to **the work of a top studio**. The bar: dropped into any theme blind, a user can name it from the chrome alone — *before* any starfield or petal appears. Turn the ambient layer off and each theme is still unmistakably itself.

### Success criteria
1. **One authoritative source of truth** for every theme's tokens. `presets.ts` is canonical; `index.css` and the Settings picker derive from it — no third hand-typed copy, no divergence.
2. **A real material/elevation system** exists and is used (layered surfaces + two-layer hue-tinted shadows + consistent light source).
3. **All 9 themes are visually distinct** — separated on lightness, hue, *and* temperature. No two read as siblings.
4. **The UI font actually loads** (no silent system-ui fallback).
5. **The ambient atmosphere is integrated into the chrome**, not a screensaver behind flat cards.
6. **Interactive states feel tactile** (hover/focus/press are designed, not `opacity: 0.88`).
7. **A scale discipline** governs radii, type, spacing, and motion — shared tokens, not arbitrary per-component values.
8. **The theme picker is a living gallery** that makes all 9 themes sell themselves.
9. All themes **ship un-gated**; `import.meta.env.DEV` walls are removed.
10. **Functionality is preserved** — theme switching, easter eggs, reduced-motion, persistence all keep working. Build stays green.

### Non-goals
- No change to app features, routing, chat/agent behavior, or backend.
- Not redrawing the V-mark / brand logo (already done in a prior sprint).
- Not adding a theme editor or user-custom themes (future).

---

## 2. Diagnosis (why the current system reads cheap)

Confirmed against the code by audit:

1. **Three contradictory sources of truth.** `presets.ts`, `index.css` (lines ~64–159), and `SettingsView` swatches (~753–762) define *different* hex + fonts for the same theme. Garden's preview is green (`#E8EDE2`) but the app ships grey-putty (`#F3F1E9`). Vance's display font is DM Serif / Cormorant / DM Serif depending on the file.
2. **UI font silently falls back to OS default** — `--font-ui: 'Geist'` has no `@font-face`; body type is system-ui. The literal cause of "looks default."
3. **Five light themes share a lightness band (L≈92–96), low chroma, warm-beige.** vance/library/studio/warm/flower blur together.
4. **No elevation system + invisible edges.** `0.5px` borders at ~4% contrast on flat cards; the glass/shadow system was deliberately flattened ("reduced compositor blur for flatter surfaces").
5. **Ambient atmosphere is a `position:fixed; z-index:1` overlay behind the chrome** that dodges hardcoded layout widths (`left: 220`, `right: 308`, `28%`). It never touches the cards → "out of place."
6. **No scale discipline** — ~7 radii (6/8/10/12/14/16 + bespoke), 3 press-scales, `opacity: 0.88` hovers.
7. **Whole system dev-gated** (`SettingsView.tsx:211`) — ornate, then walled off.
8. **One global `APPROVAL_TOKENS` amber block** stamped into every theme incl. sage/violet.

---

## 3. Architecture

### 3.1 Single source of truth
`src/lib/themes/presets.ts` is canonical. Derive everywhere else:
- **`index.css`** stops hardcoding per-theme hex. The `ThemeProvider` already maps tokens → CSS vars via `CSS_VAR_MAP`; extend that so *all* rendered values come from the provider at runtime. `index.css` keeps only **scale tokens** (radii, type, spacing, motion, default fallbacks) and structural rules — no per-theme color literals.
- **Settings picker** reads `THEMES` + `THEME_META` directly (already typed). Delete the separate `THEME_SWATCHES` map.
- Remove the Library `!important` font override (`index.css:430-444`); per-theme fonts come from tokens.

### 3.2 New token additions (extend `ThemeTokens`)
Add to the interface + `CSS_VAR_MAP`:
- **Elevation:** `shadow1`, `shadow2`, `shadowPop` (two-layer, hue-tinted toward ink, never pure black).
- **Raised surface (dark themes):** `surfaceRaised` (+5–7 L over `surface`) + a top inner-highlight token `rimHighlight`.
- **Glass (floating chrome only):** `glassBg` (e.g. `color-mix(in oklch, surface 72%, transparent)`), `glassBlur` (e.g. `blur(20px) saturate(1.4)`).
- **Secondary/signature accent:** `accent2` (optional) — e.g. ocean bioluminescent, cosmic comet-cyan, night cold-blue micro.
- **Theme-aware approval set:** derive `approval*` from each theme's accent family instead of the shared amber.

### 3.3 Scale tokens (constants in `index.css`, shared by all themes)
- **Radius:** `--r-control: 8px`, `--r-card: 12px`, `--r-overlay: 16px` (Garden may opt to 14 on cards via a token, Ocean overlays 16). Collapse the 7 ad-hoc radii to these three.
- **Type scale (modular ~1.2):** 12 / 13 / 15 / 18 / 24 / 32 / 44. Display ≥32 (theme serif), body 15 line-height 1.55, labels +0.05em tracking, display −0.015em.
- **Spacing:** 8px base (8/16/24/32/48/64). Space as the primary separator, not borders.
- **Motion:** `--ease-out: cubic-bezier(0.16,1,0.3,1)`; durations `--dur-micro: 140ms`, `--dur-std: 260ms`, `--dur-enter: 420ms`. Per-theme *temperament* overrides these multipliers (e.g. Warm/Night slower, Studio crisper). Animate transform/opacity only. Keep `prefers-reduced-motion` support.

### 3.4 Font fix
- Ship `DM Sans` as the real `--font-ui` (it's referenced; add the `@font-face`/import so it loads). Ensure all theme display serifs (DM Serif Display, Libre Baskerville, Playfair, Cormorant) are actually bundled/imported. No `'Geist'` ghost reference.

### 3.5 Color method (OKLCH)
- Author palettes in OKLCH; neutrals carry a whisper of the accent's hue (chroma ~0.004–0.012), accent at chroma 0.10–0.18.
- Pin ink-L and bg-L per theme to hold WCAG AA (body ≥4.5:1, large/UI ≥3:1) as hue rotates.
- Hex values in §4 are art-direction anchors; final values tuned in OKLCH to hit contrast. Store as hex in `presets.ts` (current format) after tuning.

---

## 4. The 9 palettes (anchors)

Light themes spread across the value axis; each owns a temperature. Darks: Night = achromatic-cold, Cosmic = chromatic-violet, Ocean = chromatic-teal.

| Theme | Temp | bg | surface | ink | ink2 | border | accent | accent2 | display font |
|---|---|---|---|---|---|---|---|---|---|
| **vance** | neutral-cool | `#FBFBFA` | `#FFFFFF` | `#16181C` | `#5E6168` | `#E6E8EA` | `#16181C` | — | DM Serif Display |
| **library** | warm | `#F2EAD9` | `#FBF6EB` | `#2A1D12` | `#6E5A45` | `#D8CBB2` | `#5A3A2E` | — | Libre Baskerville |
| **studio** | warm-neutral | `#EDE7DC` | `#FBF8F2` | `#241A0E` | `#6E5A44` | `#D4CBBC` | `#E2552F` | — | Playfair Display |
| **flower** | warm-pink | `#F7EDF1` | `#FEF8FB` | `#2A1420` | `#7A5068` | `#E2CCD6` | `#B33A6E` | — | Cormorant Garamond |
| **warm** | hot | `#F2E4C9` | `#FBF1DC` | `#221A0E` | `#7A6448` | `#DCC9A4` | `#B5731E` | — | Playfair Display |
| **garden** | cool-green | `#E4EBE0` | `#EEF3EA` | `#1C2B19` | `#52684C` | `#C2D0BA` | `#27502A` | — | DM Serif Display |
| **night** | cool-dark (achromatic) | `#0B0C0E` | `#16181B` | `#EAEDF2` | `#8A9099` | `#23262B` | `#EAEDF2` | `#7FA8D8` | DM Serif Display |
| **cosmic** | cool-dark (violet) | `#0C0A16` | `#16122A` | `#EAE6F4` | `#8878B8` | `#2A2545` | `#9B6AE8` | `#5EF0E0` | DM Serif Display |
| **ocean** | cool-dark (teal) — NEW | `#07171F` | `#0E2A33` | `#DCEEF0` | `#6E97A0` | `#1B3A44` | `#2DD4D4` | `#5EF0E0` | DM Serif Display |

For each theme `bg2/bg3`, `ink3/ink4`, `border2/border3`, `surfaceRaised` (darks), shadow tint, and the theme-aware approval set derive in OKLCH from these anchors per §3.5. Each theme also sets `patternColor`/`patternOpacity` for its atmosphere.

---

## 5. Per-theme signatures (atmosphere lives in the chrome)

Governing rule: the signature is expressed through **material + motion + accent behavior**, and the ambient layer shares those values (so it reads as one authored world, not a wallpaper).

- **vance** — *blank canvas.* Material: paper-flat, faintest `shadow1`, no glass. Motion: stillness; UI moves only on action (180ms ease-out). Accent: near-black appears only on the active element. Ambient: the single breathing V-mark is the *only* ambient motion in the whole app. (Keep triple-click V easter egg.)
- **night** — *quiet hours.* Material: dark panels with a cool top inner-highlight (moonlit edge). Motion: slow/nocturnal (~400ms). Accent: cold-white with a soft focus halo; `accent2` cold-blue micro-accent. Ambient: starfield faintly shows *through* the top-bar glass. (Keep shooting-star egg.)
- **cosmic** — *deep-focus dark.* Material: **Liquid Glass** floating chrome (palette/popovers/sidebar) the nebula refracts through; content panel near-opaque/calm. Motion: weightless parallax with inertia. Accent: violet pulses slowly (4s) on active; rare cyan comet (`accent2`). (Keep comet/parallax/constellation egg.)
- **ocean** *(NEW)* — *underwater deep-focus.* Material: layered translucent "water" panels; slow caustic light from above on surfaces. Motion: gentle current/inertia. Accent: aqua `#2DD4D4`; rare bioluminescent glow-drift (`accent2 #5EF0E0`). Egg: tap surface → bioluminescent bloom radiates and fades.
- **library** — *the long read.* Material: warm paper-grain on the reading panel + soft gutter inner-shadow; **serif in body text** (the whole point). Motion: page-turn calm (8px settle, no slide). Accent: oxblood reserved for active reading position/selection. Egg: after-dark lamp-glow warms panel edges.
- **garden** — *calm, growing.* Material: softer radii (14px) + faint top-light gradient. Motion: organic, barely-overshooting spring. Accent: forest-green "grows in" (bars/underlines animate width 0→full, 200ms). Egg: cursor-sprout trail.
- **studio** — *built for making.* Material: drafting precision; crisp **visible** hairline borders (the one theme where the line is the aesthetic) + dot-grid baked into the canvas surface. Motion: crisp/deliberate (150ms). Accent: loud coral as a decisive marker/highlight on primary hover. Egg: paint-flick on click.
- **flower** — *soft, curious.* Material: softest surfaces, generous radii, faint pink rim-light. Motion: light/playful (scale 0.98→1 + fade entrances). Accent: magenta-rose blooms under cursor on interactive elements (250ms). Egg: follow-the-cursor petal (kept; **remove the fortune-cookie quotes**).
- **warm** — *late afternoon.* Material: golden-hour gradient baked into surfaces (lighter top, warmer bottom) + soft long low-angle shadows. Motion: golden-hour slow (~320ms). Accent: burnt amber warms (hue→gold, +L) on interaction. Egg: light strengthens as the real afternoon wears on.

**Ambient cleanup that applies to all:** remove hardcoded layout-width magic numbers; atmosphere positions relative to the actual layout (CSS vars for sidebar/rail width, or container-relative), so it never desyncs. Every personality keeps its `key`-based unmount and timer cleanup; all motion honors reduced-motion.

---

## 6. Theme picker — Living Gallery

Replaces the dev-gated card list in `SettingsView`.

- **Layout:** responsive grid grouped **Light / Dark** (Dark group holds Night, Cosmic, Ocean). 9 tiles total.
- **Tile = live mini-preview:** renders real chrome at small scale — a sidebar sliver, one card, an accent control, the theme name + one-line concept — using that theme's actual tokens, with its **atmosphere running inside the tile** (scaled/cheap variant; respects reduced-motion → static).
- **States:** hover lifts (`shadow2` → `shadowPop`) and reveals the signature line (the `THEME_META.concept`/`atmosphere`); selected tile gets an accent ring + check; keyboard navigable (arrow keys + Enter), focus ring per scale token.
- **Apply:** click applies immediately (existing `ThemeProvider.setTheme`); persists as today. Optional: hovering a tile gives a brief full-app live preview (revert on mouse-leave) — nice-to-have, gated behind a flag if it risks flicker.
- **Performance:** mini-atmospheres must be lightweight (cap particles, single rAF, pause when offscreen via `IntersectionObserver`). The full-fidelity personality only mounts for the active theme as today.
- **Copy:** keep `THEME_META` concepts; ensure no placeholder/fortune-cookie text.

---

## 7. Un-gating
- Remove the `import.meta.env.DEV` gate at `SettingsView.tsx:211` (and any sibling gates). All 9 themes selectable in production.
- Add `ocean` to `ThemeId`, `THEMES`, `THEME_META`, `ThemePersonality` dispatcher, and create `OceanPersonality.tsx`.
- Update any "monochrome-only doctrine" comments to reflect the new multi-theme product decision.

---

## 8. Rollout order (theme by theme, after the foundation)

**Phase 0 — Foundation (do once, unblocks everything):**
1. Single source of truth: provider drives all CSS vars; strip per-theme literals + `THEME_SWATCHES` + Library `!important`.
2. Font fix (DM Sans + display serifs actually load).
3. Scale tokens (radius/type/spacing/motion) in `index.css`; refactor components to use them.
4. Elevation/material tokens + glass tokens added to `ThemeTokens`/`CSS_VAR_MAP` and consumed by the shared card/button/input/panel styles.
5. Interactive-state pass (hover/focus/press) on shared components using the new tokens.

**Phase 1 — Palettes:** retune all 9 token sets in OKLCH to the §4 anchors (incl. theme-aware approval + derived neutrals). Verify contrast AA per theme.

**Phase 2 — Per-theme signatures + ambient-in-chrome:** one theme at a time, in this order so the highest-impact/most-shipped land first:
`vance → night → ocean → cosmic → library → studio → garden → flower → warm`.
Each: signature material, motion temperament, accent behavior, atmosphere rewrite (layout-aware, integrated), easter egg verified, reduced-motion verified.

**Phase 3 — Living Gallery picker** + un-gate.

**Phase 4 — Verification:** build green, every theme screenshotted in the running app, contrast checks, reduced-motion pass, no timer leaks on switch.

---

## 9. Testing / verification
- `npm run build` green after each phase.
- Manual: launch the app, switch through all 9 themes, screenshot each (chrome + a card + composer + picker). Confirm distinctness with atmosphere OFF.
- Contrast: spot-check body/secondary/accent against bg per theme for WCAG AA.
- Reduced-motion: all atmospheres quiet; no functionality lost.
- Switch-leak check: rapid theme switching leaves no orphan timers/listeners (the `key` remount already guards this — verify for Ocean + gallery mini-previews).
- Picker: keyboard nav + selection + persistence.

## 10. Risks / mitigations
- **OKLCH→hex contrast drift:** tune with a contrast check per theme before committing palettes (Phase 1 gate).
- **Gallery perf (9 live atmospheres):** cap particles, IntersectionObserver pause, static under reduced-motion.
- **Glass perf on Electron:** reserve blur for floating chrome only (cosmic/ocean/night top bar), never reading surfaces.
- **Scope creep across 9 themes:** Phase 0 foundation must land and be reviewed before per-theme work; each theme is an independent, reviewable unit.

---

## 11. Design skills to invoke during implementation
- `redesign-existing-projects` — lead the audit→uplift over `presets.ts` + chrome without breaking function.
- `high-end-visual-design` — enforce the material/elevation/type/motion "expensive" standard and block cheap defaults.
- `apple-hig-expert` (2026 Liquid Glass) — the glass/vibrancy layer for cosmic/ocean/night.
