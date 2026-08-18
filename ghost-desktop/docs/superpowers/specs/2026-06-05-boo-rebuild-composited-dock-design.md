# Boo 2.0 — Composited Unit + Chrome Dock (Full Rebuild)

**Date:** 2026-06-05
**Status:** Approved direction, pre-implementation
**Supersedes the Boo runtime** shipped in `2026-06-05-vance-boo-mascot-atmospheres` and `…-boo-polish-and-living-icons-design`. Keeps Boo's *idea* (ghost easter-egg mascot) and the round-3 face art; rebuilds the runtime.
**App:** `ghost-ai/ghost-desktop`. Branch: `claude/vance-boo-rebuild`.

---

## 1. Why a rebuild (root cause)

Every prior round looked worse despite nicer art because of the **layout architecture**, not the drawing:

Boo, his held prop, his furniture, and his reaction FX were **four independent absolutely-positioned elements** in a `position:fixed` overlay, manually coordinate-matched with `calc(56px + offset)` against a guessed per-theme anchor. Consequences (all owner-reported):

1. **"Positioning is weird"** — Boo is pinned in fixed px over dead canvas space, related to no real element; drifts across window sizes/themes.
2. **"Effects don't follow elements"** — prop/FX are *siblings* of Boo, not children. The moment he bobs / poses / reclines, they desync (shades stay put, water misses the plant). `heldProp`/`groundProp` was a band-aid; the layout fundamentally can't stay in sync.
3. **"Looks cheap / scattered / placed randomly"** — reads as loose SVG bits near each other, and each theme hard-codes its own jittered coordinates.

**Fix:** stop positioning the pieces independently. Draw Boo + prop + furniture + gag-FX in **one SVG coordinate space**, and anchor that one unit to **real UI chrome** instead of magic pixels. Then nothing can drift (it's one drawing sharing one transform) and placement is deterministic (relative to a real element).

### Decisions locked with owner
- **Presence:** *Ambient perch + rare full scenes.* A tiny Boo is always docked to the chrome; the full themed vignette appears only occasionally (idle-triggered), then collapses back to the perch.
- **Anchor:** *Real UI chrome.* Boo docks into the `<main>` content region (already `position:relative`), bottom-right, above the composer — not `position:fixed` px.

### Success criteria
1. A held prop / furniture / reaction **cannot** visually desync from Boo (same SVG coordinate space — verified by reclining/posing him and confirming the prop tracks).
2. Boo's placement is identical across all 11 themes (one dock rule); only *content* (prop, furniture, gag, FX) changes per theme.
3. Perch is always present (ambient); full scene appears rarely and collapses cleanly.
4. Build green (`tsc -b && vite build`), lint ≤ baseline (59 err / 11 warn), all 11 themes screenshot-verified at **both** perch and forced-scene, reduced-motion safe, no timer/listener leak on theme switch.

### Non-goals
- No change to full-screen *atmosphere* FX (petals, stars, sand, bubbles) — those were never the desync problem; they stay in the personality overlays. Cosmic UFO + constellations and night constellations are added there (full-screen sky behind Boo).
- No new raster/Lottie assets — inline SVG only. No app-wide icon migration.
- Boo's core concept unchanged (ghost easter-egg mascot).

---

## 2. Architecture

Clean separation of two concerns that were previously tangled:

- **Atmosphere (full-screen, behind everything):** stays in `themes/personalities/*Personality.tsx`. Each is `position:fixed; inset:0; pointer-events:none; z-index:1`. These render ONLY ambient theme FX now — **all Boo mounts and their `calc()` reaction offsets are removed.** New: cosmic gets a drifting UFO + constellation layer; night gets constellations + a make-a-wish star (full-screen sky; Boo merely gazes up at them from his dock).
- **Character (one composited unit, docked to chrome):** new `boo/` runtime, mounted ONCE.

### Components (new `boo/` runtime)

**`BooScene.tsx`** — the single-SVG renderer. ONE `<svg>`, one coordinate space. Internal structure:
```
<svg viewBox=… overflow:visible>
  {furniture}                         ← scene-scale only; STATIC, behind body (e.g. lounger, sprout)
  <g class="boo-body" transform=pose+bob>   ← pose: float | recline | lookup; bob animates this group
    {held}                            ← prop drawn in Boo's coords; CHILD of body group → moves with him
    <path body/>
    <g transform=gaze>{eyes + catchlights}</g>
    <path smile/> <path belly-V/>
  </g>
  {fx}                                ← reaction / gag FX (water droplets, Zs, hearts) IN svg coords
</svg>
```
Props: `{ themeId, scale: "perch"|"scene", phase, pointer, reduceMotion, onClick }`. Carries the round-3 face (real smile `M24 38 Q28 42 32 38`, r=4 eyes at cx22/34 cy30 + catch-lights, soft dome body path, two-part contact shadow, tint `var(--boo-tint, var(--accent))`). `scale="perch"` → small (~36px), body + minimal held (e.g. shades), gentle bob only. `scale="scene"` → full viewBox (~220×190) with furniture + held + gag-FX.

**`booThemes/` (registry, one file per theme + barrel `index.ts`)** — each theme exports a `BooThemeConfig`:
```ts
interface BooThemeConfig {
  pose: "float" | "recline" | "lookup";
  perchHeld?: ReactNode;     // <g> drawn in Boo coords, shown on the perch
  furniture?: ReactNode;     // <g>, scene only, static behind body
  sceneHeld?: ReactNode;     // <g>, scene, child of body group
  gagFx?: (phase: BooPhase) => ReactNode;   // <g> idle/gag FX in svg coords
  reactionFx?: ReactNode;    // <g> click reaction in svg coords
  reactionClass: string;     // body-group animation class on "reacting"
}
```
**No coordinates live per theme** beyond SVG-unit slots that are relative to Boo's body — placement of the *unit* is owned by the dock. One file per theme so parallel agents don't collide.

**`booProps.tsx`** — rewritten: every prop is now a `<g transform="translate(…)">` group authored on **Boo's** coordinate grid (NOT a standalone `<svg position:absolute right:-32>`). Same shared visual language (stroke 2 / 1, round caps, filled silhouette + tint-dark outline, `#EFE7D8` cream for paper/glass only, ≤6 paths). BeachChair → furniture group; Shades → worn group over the eyes; WateringCan/Telescope/Book/SketchPad → held groups.

**`useBooVisit.ts` (v2)** — perch-always + rare-scene scheduler. Returns `{ mode: "perch"|"scene", phase: BooPhase, pointer, onBooClick, found }`.
- Perch visible whenever motion is enabled (ambient). Idle scheduler (existing thresholds) occasionally flips `mode:"scene"` for STAY_MS (expand → hold → collapse → perch). `found` written to localStorage when a scene first plays. Click → `reacting` (themed in scene, light wave on perch).
- Strict react-hooks rules preserved: lazy `useState(()=>…)`, `phaseRef` synced in effect, `Date.now()` only in mount/interval effects, no `Math.random()`/ref reads in render, no sync setState-in-effect (rAF/timeout wrapped). `BOO_FORCE` dev flag screenshots; **false on commit.**

**`BooDock.tsx`** — mounted ONCE inside `<main>` in `AppShell.tsx` (the `position:relative` content region). Reads `useTheme().activeId` + `useBooVisit(themeId)`, renders `<BooScene>` anchored `position:absolute; right; bottom` (one rule, all themes). `scale` follows `mode`; expand/collapse is a GPU transform/opacity transition. `pointer-events:auto` only on Boo himself.

### Wiring changes
- `AppShell.tsx`: add `<BooDock />` inside `<main>`.
- `ThemePersonality.tsx` + all 11 `*Personality.tsx`: strip Boo (`<Boo>`, `useBooVisit`, reaction offset blocks). Keep/clean atmosphere; add cosmic UFO+constellations, night constellations.
- `reactions.ts`: keep the per-theme class map (consumed by configs).
- `SettingsView.tsx` "Found Boo N/11" indicator: unchanged (still reads `vance:boo-found:*`).

---

## 3. Per-theme content (locked)

| Theme | Perch | Scene + gag | Reaction (click) |
|---|---|---|---|
| **warm** | lounging, shades on | reclines INTO striped lounger (furniture); dozing Z's | sunburn jump, shades fly (in-SVG) |
| **garden** | holding watering can | leans over sprout (furniture), **pours**, droplets land, sprout perks | sneeze, petal puff |
| **cosmic** | glancing up | telescope (held), pose=lookup gazing UP; UFO + constellations live in full-screen sky | startled bonk |
| **night** | sleepy | pose=lookup; constellations + make-a-wish star brighten (full-screen) | catch-a-star |
| **library** | book held | reading; doze-startle Z→! | shush |
| **studio** | sketch pad held | idea spark (lightbulb) | proud V reveal |
| **ocean** | diver | drifts; exhales a bubble; curious fish peeks | spook |
| **flower** | leans to flower | heart pop | petal bonk |
| **light** | minimal | small friendly wave | wave |
| **dark** | minimal | small friendly wave | wave |
| **vance** | snoop peek | peeks/snoops at blank canvas | caught → poof |

---

## 4. Rollout

**P0 — Shared core (built first, single-owner for quality):** `BooScene.tsx`; `useBooVisit.ts` v2; `booProps.tsx` → `<g>` groups; `BooDock.tsx`; `booThemes/index.ts` barrel + `BooThemeConfig` type + placeholder configs for all 11; `AppShell` wiring; strip Boo from all 11 personalities + `ThemePersonality`. Must compile green with placeholders before fan-out.
**P1 — Per-theme content (parallel agents, separate files):** fill each `booThemes/<theme>.tsx` config + bespoke `<g>` art + add that theme's atmosphere bits (cosmic UFO/constellations, night constellations) in its `*Personality.tsx`.
**P2 — Verify:** `BOO_FORCE` screenshot sweep over all 11 (perch + scene), build green, lint ≤ baseline, reduced-motion, switch-leak; set `BOO_FORCE=false`; merge to `main`.

## 5. Verification model
No test framework — `npm run build` (tsc) + `npm run lint` (≤ baseline 59 err / 11 warn) + `npm run screenshot` (needs `npm run dev` on :5173). Boo verified by `BOO_FORCE=true` screenshots, reset to false before final commit. Strict `react-hooks` lint rules apply throughout.

## 6. Risks
- **Single-SVG viewBox sizing** — perch vs scene need different logical sizes; pick one viewBox and scale via the container, or two scale presets. Verify the prop/body alignment in both.
- **Dock vs sidebar/right-rail collision** — anchor inside `<main>` (already clear of the 220px sidebar); confirm with right-rail visible.
- **useBooVisit v2 mode/phase interplay** — easy to reintroduce setState-in-effect; keep the lint-safe patterns from v1.
- **Stripping personalities** — don't delete atmosphere by accident; remove ONLY Boo mounts + reaction-offset blocks.
- **Parallel-file discipline** — one file per theme config; agents never touch the shared core or each other's files.
