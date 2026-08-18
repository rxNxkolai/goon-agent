# Boo Mascot + Artistic Theme Atmospheres — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 9 themes' cheap particle atmospheres with authored animated SVG scenes, and add **Boo** — a shared ghost mascot who appears as a rare, funny, interactive easter egg doing a theme-fitting activity with a comedic click reaction.

**Architecture:** A reusable Boo system (`Boo.tsx` presentational character + `useBooVisit.ts` appearance/discovery/reduced-motion scheduler + `booProps.tsx` SVG props) built once, then each `*Personality.tsx` becomes an authored scene that mounts Boo with a theme activity. All inline SVG + CSS keyframes/rAF (no new deps), premium easing, reduced-motion guards, one rAF per scene, `key`-remount isolation prevents leaks.

**Tech Stack:** Electron + React 18 + TypeScript (strict) + Vite. **No test runner — `tsc -b` is the correctness harness; `npm run lint` (≤ baseline) and `npm run screenshot` are the gates.** Work on branch `claude/vance-boo-mascot`.

---

## Verification model (read once)
No unit tests; do not add a framework. Each task verifies with:
- **`npm run build`** → `tsc -b && vite build` (the type gate; ignore the pre-existing "chunks > 500 kB" warning).
- **`npm run lint`** → must stay ≤ baseline **60 errors / 11 warnings**.
- **`npm run screenshot`** → needs `npm run dev` on :5173; captures each theme. Boo appears rarely, so during dev set `BOO_FORCE = true` (Task 2) to force him on for screenshots, then set it back to `false` before committing.
- **Commit** after each green task. All commands run from `C:\Users\nikol\projects\ghost-ai\ghost-desktop`.

The existing personalities (`CosmicPersonality.tsx` is the richest) are the structural template: `position:fixed; inset:0; pointer-events:none; z-index:1`, `usePrefersReducedMotion()`, deterministic hardcoded data, rAF throttling, every timer/listener cleaned up on unmount, keyframes injected via a `<style>` tag. Re-read Cosmic before starting.

---

## File Structure

**Create (Phase 0 — Boo system):**
- `src/components/themes/boo/Boo.tsx` — presentational ghost character (body, eyes that track a pointer, faint V emblem, idle float, reaction animation slot). ~150 lines.
- `src/components/themes/boo/useBooVisit.ts` — appearance scheduler + pointer tracking + discovery persistence + reduced-motion + click→react. ~130 lines.
- `src/components/themes/boo/booProps.tsx` — small tintable SVG props (telescope, book, wateringCan, beachChair+shades, sketchPad, etc.). One file of tiny components.
- `src/components/themes/boo/reactions.ts` — `BooReactionId` union + per-theme reaction timing/metadata.

**Modify (Phase 1 — one per theme):** each `src/components/themes/personalities/<Theme>Personality.tsx` — author the Layer-1 scene + mount Boo. If a scene's static SVG data is large, split into a sibling `<Theme>.scene.tsx`.

**Modify (Phase 2):** `src/components/views/SettingsView.tsx` (or the `ThemeGallery` area) — add a subtle "Found Boo N/9" indicator reading `localStorage`.

---

## PHASE 0 — Boo foundation

### Task 1: `Boo.tsx` — the character

**Files:** Create `src/components/themes/boo/Boo.tsx`

- [ ] **Step 1: Write the component**

```tsx
import { useRef, type CSSProperties, type ReactNode } from "react";
import type { ReactElement } from "react";

export type BooPhase = "hidden" | "entering" | "idle" | "reacting" | "leaving";

export interface BooProps {
  /** ghost body fill; defaults to the theme accent */
  tint?: string;
  phase: BooPhase;
  /** viewport-space cursor for eye tracking; null = look forward */
  pointer: { x: number; y: number } | null;
  reduceMotion: boolean;
  /** theme prop(s) rendered next to Boo (telescope, book, ...) */
  activity?: ReactNode;
  /** which comedic class to apply while phase==="reacting" */
  reactionClass?: string;
  onClick?: () => void;
  /** positioning supplied by the scene (left/right/bottom/transform-origin) */
  style?: CSSProperties;
}

const KEYFRAMES = `
@keyframes booFloat { 0%,100% { transform: translateY(0) rotate(0deg);} 50% { transform: translateY(-7px) rotate(-1.5deg);} }
@keyframes booIn  { from { opacity:0; transform: translateY(14px) scale(0.9);} to { opacity:1; transform: translateY(0) scale(1);} }
@keyframes booOut { from { opacity:1; transform: translateY(0) scale(1);} to { opacity:0; transform: translateY(10px) scale(0.92);} }
`;

export function Boo({
  tint = "var(--accent)", phase, pointer, reduceMotion, activity, reactionClass, onClick, style,
}: BooProps): ReactElement | null {
  const wrapRef = useRef<HTMLDivElement | null>(null);

  if (phase === "hidden") return null;

  // Eye gaze offset toward the pointer (computed from Boo's own rect).
  let gx = 0, gy = 0;
  if (pointer && wrapRef.current && !reduceMotion) {
    const r = wrapRef.current.getBoundingClientRect();
    const dx = pointer.x - (r.left + r.width / 2);
    const dy = pointer.y - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    gx = (dx / d) * 1.6;
    gy = (dy / d) * 1.4;
  }

  const enterAnim =
    reduceMotion ? "none"
    : phase === "entering" ? "booIn 520ms cubic-bezier(0.16,1,0.3,1) both"
    : phase === "leaving" ? "booOut 460ms ease-in both"
    : undefined;

  const floatAnim = reduceMotion || phase !== "idle" ? "none" : "booFloat 4.5s ease-in-out infinite";

  return (
    <div
      ref={wrapRef}
      onClick={onClick}
      className={phase === "reacting" ? reactionClass : undefined}
      style={{
        position: "absolute",
        pointerEvents: onClick ? "auto" : "none",
        cursor: onClick ? "pointer" : "default",
        animation: enterAnim,
        ...style,
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />
      {activity}
      <div style={{ animation: floatAnim }}>
        <svg width="56" height="68" viewBox="0 0 62 74" aria-hidden="true">
          {/* body */}
          <path
            d="M31 5 C16 5 10 17 10 32 L10 60 C10 64 14 64 17 60 C19 57 22 57 24 60 C26 63 30 63 32 60 C34 57 37 57 39 60 C41 63 45 63 47 60 C50 64 52 64 52 60 L52 32 C52 17 46 5 31 5 Z"
            fill={tint}
          />
          {/* faint V emblem */}
          <path d="M23 40 L31 49 L39 40" fill="none" stroke="rgba(0,0,0,0.18)" strokeWidth="2.4"
                strokeLinecap="round" strokeLinejoin="round" />
          {/* eyes (track pointer) */}
          <g transform={`translate(${gx} ${gy})`}>
            <circle cx="24" cy="30" r="3" fill="#15131c" />
            <circle cx="40" cy="30" r="3" fill="#15131c" />
          </g>
        </svg>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Build** — Run `npm run build`. Expected: PASS (tsc compiles the component).
- [ ] **Step 3: Commit** — `git add src/components/themes/boo/Boo.tsx && git commit -m "feat(boo): presentational ghost character with eye-tracking + idle/enter/leave"`

---

### Task 2: `useBooVisit.ts` — appearance scheduler, discovery, reduced-motion

**Files:** Create `src/components/themes/boo/useBooVisit.ts`

- [ ] **Step 1: Write the hook**

```tsx
import { useEffect, useRef, useState, useCallback } from "react";
import type { ThemeId } from "../../../lib/themes/presets";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import type { BooPhase } from "./Boo";

/** Dev switch: force Boo visible immediately for screenshots/manual testing.
 *  MUST be false in commits. */
export const BOO_FORCE = false;

const IDLE_BEFORE_VISIT_MS = 60_000; // appears after this much no-interaction…
const VISIT_CHANCE = 0.5;            // …with this probability per check
const CHECK_EVERY_MS = 20_000;
const STAY_MS = 11_000;
const REACTION_MS = 1_100;

export interface BooVisit {
  phase: BooPhase;
  pointer: { x: number; y: number } | null;
  onBooClick: () => void;
  found: boolean;
}

export function useBooVisit(themeId: ThemeId): BooVisit {
  const reduceMotion = usePrefersReducedMotion();
  const [phase, setPhase] = useState<BooPhase>("hidden");
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [found, setFound] = useState<boolean>(() => {
    try { return localStorage.getItem(`vance:boo-found:${themeId}`) !== null; } catch { return false; }
  });

  const lastActivityRef = useRef<number>(Date.now());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const phaseRef = useRef<BooPhase>("hidden");
  phaseRef.current = phase;

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  // mark "discovered" once he's actually present
  useEffect(() => {
    if (phase === "idle" && !found) {
      try { localStorage.setItem(`vance:boo-found:${themeId}`, "1"); } catch { /* ignore */ }
      setFound(true);
    }
  }, [phase, found, themeId]);

  // appearance scheduler + reduced-motion gate
  useEffect(() => {
    if (reduceMotion) { setPhase("hidden"); return; }

    const startVisit = () => {
      setPhase("entering");
      const t1 = setTimeout(() => setPhase("idle"), 520);
      const t2 = setTimeout(() => setPhase("leaving"), STAY_MS);
      const t3 = setTimeout(() => setPhase("hidden"), STAY_MS + 460);
      timers.current.push(t1, t2, t3);
    };

    if (BOO_FORCE) { startVisit(); return clearTimers; }

    const iv = setInterval(() => {
      if (phaseRef.current !== "hidden") return;
      const idleFor = Date.now() - lastActivityRef.current;
      if (idleFor >= IDLE_BEFORE_VISIT_MS && Math.random() < VISIT_CHANCE) startVisit();
    }, CHECK_EVERY_MS);

    return () => { clearInterval(iv); clearTimers(); };
  }, [reduceMotion, themeId]);

  // activity + pointer tracking (rAF-throttled), only meaningful while visible
  useEffect(() => {
    if (reduceMotion) return;
    let raf: number | null = null; let px = 0, py = 0;
    const onMove = (e: MouseEvent) => {
      lastActivityRef.current = Date.now();
      px = e.clientX; py = e.clientY;
      if (raf !== null) return;
      raf = requestAnimationFrame(() => { raf = null; setPointer({ x: px, y: py }); });
    };
    const onKey = () => { lastActivityRef.current = Date.now(); };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("keydown", onKey);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [reduceMotion]);

  const onBooClick = useCallback(() => {
    if (phaseRef.current !== "idle") return;
    setPhase("reacting");
    const t = setTimeout(() => setPhase("idle"), REACTION_MS);
    timers.current.push(t);
  }, []);

  return { phase, pointer, onBooClick, found };
}
```

- [ ] **Step 2: Build** — Run `npm run build`. Expected: PASS.
- [ ] **Step 3: Lint** — Run `npm run lint`. Expected: ≤ 60 errors / 11 warnings.
- [ ] **Step 4: Commit** — `git add src/components/themes/boo/useBooVisit.ts && git commit -m "feat(boo): visit scheduler + discovery persistence + reduced-motion gate"`

---

### Task 3: `booProps.tsx` — shared SVG props + `reactions.ts`

**Files:** Create `src/components/themes/boo/booProps.tsx`, `src/components/themes/boo/reactions.ts`

- [ ] **Step 1: `reactions.ts`** — central reaction ids + per-theme metadata + the reaction CSS class names (the keyframes themselves live in each scene's `<style>` or a shared injected block; this file is the contract).

```ts
import type { ThemeId } from "../../../lib/themes/presets";

export type BooReactionId =
  | "vance-caught" | "night-catch" | "cosmic-bonk" | "ocean-spook"
  | "library-shush" | "garden-sneeze" | "studio-reveal" | "flower-bonk" | "warm-sunburn";

/** CSS class applied to Boo's wrapper while reacting; the scene defines the keyframe. */
export const REACTION_CLASS: Record<ThemeId, string> = {
  vance: "boo-rx-caught", night: "boo-rx-catch", cosmic: "boo-rx-bonk", ocean: "boo-rx-spook",
  library: "boo-rx-shush", garden: "boo-rx-sneeze", studio: "boo-rx-reveal", flower: "boo-rx-bonk",
  warm: "boo-rx-sunburn",
};
```

- [ ] **Step 2: `booProps.tsx`** — start with one fully-worked prop (the telescope) so the pattern is set; add others as each theme needs them (do not pre-build unused props — YAGNI).

```tsx
import type { ReactElement } from "react";

/** A small tripod telescope, tinted via the `color` prop (accent). */
export function Telescope({ color = "var(--accent)" }: { color?: string }): ReactElement {
  return (
    <svg width="58" height="58" viewBox="0 0 60 60" aria-hidden="true"
         style={{ position: "absolute", right: -42, bottom: 2 }}>
      <line x1="14" y1="52" x2="48" y2="22" stroke={color} strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="50" cy="20" r="6" fill="none" stroke={color} strokeWidth="3" />
      <line x1="10" y1="54" x2="20" y2="46" stroke="rgba(255,255,255,0.35)" strokeWidth="3" strokeLinecap="round" />
      <line x1="18" y1="54" x2="12" y2="46" stroke="rgba(255,255,255,0.35)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
```

- [ ] **Step 3: Build + commit** — `npm run build` (PASS), then `git add src/components/themes/boo/booProps.tsx src/components/themes/boo/reactions.ts && git commit -m "feat(boo): reaction contract + telescope prop (props added per-theme as needed)"`

---

## PHASE 1 — Scenes + Boo, theme by theme

Each task: (A) author the Layer-1 **scene** (replace particles with an authored, animated SVG vignette — premium easing, idle loop), (B) mount **Boo** via the shared pattern below with that theme's **activity prop** and **comedic reaction keyframe**, (C) reduced-motion + cleanup + screenshot (with `BOO_FORCE=true` during dev, reset to `false` before commit).

**The Boo mount pattern (identical in every scene — copy this, change only the marked parts):**

```tsx
// inside <Theme>Personality.tsx
import { Boo } from "../boo/Boo";
import { useBooVisit } from "../boo/useBooVisit";
import { REACTION_CLASS } from "../boo/reactions";
// ...inside the component:
const boo = useBooVisit("<themeId>");          // CHANGE per theme
// ...inside the returned overlay JSX:
<Boo
  phase={boo.phase}
  pointer={boo.pointer}
  reduceMotion={reduceMotion}
  onClick={boo.onBooClick}
  reactionClass={REACTION_CLASS["<themeId>"]}  // CHANGE per theme
  activity={/* CHANGE: theme prop(s), e.g. <Telescope/> */ null}
  style={{ /* CHANGE: where Boo sits, e.g. */ left: "46%", bottom: "30%" }}
/>
```

The reaction keyframe (e.g. `@keyframes boo-rx-sunburn`) goes in that scene's injected `<style>` block; the `.boo-rx-*` class applies it for `REACTION_MS` (1.1s) while `phase==="reacting"`. Keep each reaction a snappy ≤1.1s spring that visually returns to rest.

> Reuse what already works in each personality (cosmic's self-drawing constellations, night's shooting star, ocean's caustics) but re-author the *particle* parts into scene art. Remove leftover dot-spam.

### Task 4: cosmic — telescope + eye-bonk/UFO (validates the whole Boo system live)

**Files:** Modify `src/components/themes/personalities/CosmicPersonality.tsx`

- [ ] **Step 1:** Keep the nebula + self-drawing constellations + parallax stars. Remove the bulk "dust" dot loop (the cheap part); if you want residual depth, keep ≤8 of the largest stars with real twinkle. This is the scene polish.
- [ ] **Step 2:** Mount Boo (pattern above) with `useBooVisit("cosmic")`, `activity={<Telescope/>}`, positioned mid-canvas (`left:"44%", bottom:"34%"`).
- [ ] **Step 3:** Add the reaction: a `boo-rx-bonk` keyframe (Boo lurches toward the telescope, one eye scales big for a beat) in the scene's `<style>`, plus a tiny **UFO** that blips across once when reacting (a small ellipse that slides in, wiggles, slides out — render it conditionally while `boo.phase==="reacting"`). Author the UFO inline (a `<svg>` saucer ~24px).
- [ ] **Step 4:** Verify live: set `BOO_FORCE = true` in `useBooVisit.ts`, `npm run dev`, confirm Boo enters → eyes follow cursor → click bonks + UFO blips → returns to idle → drifts off after ~11s. Then set `BOO_FORCE = false`.
- [ ] **Step 5:** `npm run build` + `npm run lint` (≤ baseline). Screenshot cosmic (with FORCE on, then off).
- [ ] **Step 6:** Commit `feat(boo): cosmic scene — telescope stargazing + eye-bonk/UFO reaction`.

### Task 5: night — stargazing + catch-a-shooting-star

**Files:** `NightPersonality.tsx`
- [ ] **Step 1:** Author the sky: re-author the star *dots* into a layered constellation field with varied glow/twinkle + a soft drifting Milky-Way band (a faint diagonal gradient ellipse, slow drift). Keep the real shooting star.
- [ ] **Step 2:** Mount Boo `useBooVisit("night")`, no prop (hands-behind-head idle is in the body float), seated lower (`left:"40%", bottom:"26%"`).
- [ ] **Step 3:** Reaction `boo-rx-catch`: on click, a shooting star streaks past and Boo lunges up (translateY up + reach), misses, settles. Spawn the streak conditionally during `reacting`.
- [ ] **Step 4:** FORCE-test, reduced-motion check, build+lint, screenshot. Reset FORCE. Commit `feat(boo): night scene — constellation sky + catch-a-star reaction`.

### Task 6: ocean — diver drift + fish-spook

**Files:** `OceanPersonality.tsx`
- [ ] **Step 1:** Keep caustics + god-rays. Replace the rising-mote dots with: occasional **rising bubbles** (a few, real arcs) + a slow **school of tiny fish silhouettes** crossing once in a while (a small group of `<path>` fish translating across, looping with a long delay).
- [ ] **Step 2:** Mount Boo `useBooVisit("ocean")` drifting (slow horizontal bob in the float), `left:"42%", bottom:"40%"`.
- [ ] **Step 3:** Reaction `boo-rx-spook`: a little fish darts at Boo; Boo puffs (scale up) + spins (rotate) + emits a bubble flurry, then re-drifts. Spawn fish+bubbles during `reacting`.
- [ ] **Step 4:** FORCE-test, reduced-motion, build+lint, screenshot, reset FORCE. Commit `feat(boo): ocean scene — bubbles/fish + spook reaction`.

### Task 7: warm — beach-chair tanning + sunburn (the hero gag)

**Files:** `WarmPersonality.tsx`, add `BeachChair`/`Shades` to `booProps.tsx`
- [ ] **Step 1:** Keep/strengthen god-rays + slow dust; long warm shadows. This is the scene.
- [ ] **Step 2:** Author `BeachChair` + `Shades` props in `booProps.tsx` (tintable). Mount Boo `useBooVisit("warm")` reclined in the chair wearing shades (compose chair behind + shades on Boo via `activity`), `right:"18%", bottom:"22%"`.
- [ ] **Step 3:** Reaction `boo-rx-sunburn`: on click Boo **jumps up** (translateY up fast), flashes pink (`filter: hue/saturate` or a pink overlay), a small "!" pops, fans himself, then flops back into the chair. Snappy spring, returns to reclined idle.
- [ ] **Step 4:** FORCE-test, reduced-motion, build+lint, screenshot, reset FORCE. Commit `feat(boo): warm scene — beach-chair tanning + sunburn reaction`.

### Task 8: library — reading by lamp + shush

**Files:** `LibraryPersonality.tsx`, add `Book` prop
- [ ] **Step 1:** Author the scene: warm lamp-glow (keep) + dust motes in the beam + a soft **shelf/book-stack silhouette** at one edge. Remove stray single-mote cheapness; make the beam intentional.
- [ ] **Step 2:** `Book` prop in `booProps.tsx`. Mount Boo `useBooVisit("library")` curled with the book (`activity={<Book/>}`), `left:"44%", bottom:"30%"`; idle turns a page occasionally (a page flip micro-anim).
- [ ] **Step 3:** Reaction `boo-rx-shush`: Boo raises a "finger" (a small stroke), a "shh" mark appears, hides behind the book (book scales up over eyes), peeks back. 
- [ ] **Step 4:** FORCE-test, reduced-motion, build+lint, screenshot, reset FORCE. Commit `feat(boo): library scene — reading lamp + shush reaction`.

### Task 9: garden — watering a sprout + sneeze

**Files:** `GardenPersonality.tsx`, add `WateringCan` prop
- [ ] **Step 1:** Replace falling specks with a **living corner**: a sprout that slowly grows (path length / scale over a long loop), leaves swaying (subtle skew), an occasional **butterfly silhouette** crossing.
- [ ] **Step 2:** `WateringCan` prop. Mount Boo `useBooVisit("garden")` tilting the can over the sprout, `left:"40%", bottom:"24%"`.
- [ ] **Step 3:** Reaction `boo-rx-sneeze`: the sprout pops a bloom in Boo's face; Boo rears back + "achoo" (quick head-snap + small petal burst), petals scatter, returns to watering.
- [ ] **Step 4:** FORCE-test, reduced-motion, build+lint, screenshot, reset FORCE. Commit `feat(boo): garden scene — growing sprout + sneeze reaction`.

### Task 10: studio — sketching + proud V reveal

**Files:** `StudioPersonality.tsx`, add `SketchPad` prop
- [ ] **Step 1:** Author the desk: visible blueprint grid (keep) + a **technical line that draws itself then erases** on a loop (stroke-dashoffset). Coral marks.
- [ ] **Step 2:** `SketchPad` prop. Mount Boo `useBooVisit("studio")` at a tiny desk sketching, `left:"42%", bottom:"26%"`.
- [ ] **Step 3:** Reaction `boo-rx-reveal`: Boo flips the pad to show a little **V doodle** (a pad that rotates to face you revealing a hand-drawn V), then bashfully tucks it back.
- [ ] **Step 4:** FORCE-test, reduced-motion, build+lint, screenshot, reset FORCE. Commit `feat(boo): studio scene — self-drawing sketch + proud-V reaction`.

### Task 11: flower — curious with a petal + bonk

**Files:** `FlowerPersonality.tsx`
- [ ] **Step 1:** Re-author petals into **real tumbling arcs** (vary rotation/drift, fewer but nicer) + a **corner flower that slowly blooms** open/closed.
- [ ] **Step 2:** Mount Boo `useBooVisit("flower")` batting at a single petal that orbits him, `left:"46%", bottom:"30%"`. (Replaces the old curious-petal egg — remove that prior code.)
- [ ] **Step 3:** Reaction `boo-rx-bonk` (shared id with flower): a petal bonks Boo's head; he shakes it off (quick wobble) + a tiny giggle squash-stretch, resumes.
- [ ] **Step 4:** FORCE-test, reduced-motion, build+lint, screenshot, reset FORCE. Commit `feat(boo): flower scene — blooming flower + petal-bonk reaction`.

### Task 12: vance — edge peek + caught

**Files:** `VancePersonality.tsx`
- [ ] **Step 1:** Keep it near-empty (its identity): faint grain + the one breathing V-mark. No added ambient.
- [ ] **Step 2:** Mount Boo `useBooVisit("vance")` **peeking from a screen edge** (positioned half-off at `left:0, top:"40%"`, only half visible), snooping. Keep the triple-click V easter egg intact.
- [ ] **Step 3:** Reaction `boo-rx-caught`: on click Boo freezes (a beat), eyes widen, then **poofs** away fast (scale down + fade + a tiny puff ring). After the reaction he stays hidden longer (it's vance — restraint).
- [ ] **Step 4:** FORCE-test, reduced-motion, build+lint, screenshot, reset FORCE. Commit `feat(boo): vance scene — edge-peek + caught/poof reaction`.

---

## PHASE 2 — Discovery surface

### Task 13: "Found Boo N/9" indicator

**Files:** Modify `src/components/views/SettingsView.tsx`

- [ ] **Step 1:** Add a small helper that counts discovery flags:

```tsx
import { THEMES } from "../../lib/themes/presets";
function booFoundCount(): number {
  try { return THEMES.filter(t => localStorage.getItem(`vance:boo-found:${t.id}`) !== null).length; }
  catch { return 0; }
}
```

- [ ] **Step 2:** Under the `ThemeGallery` in the Personalization tab, render a subtle line: `Found Boo · {booFoundCount()}/9` using the existing `.v-nav-section`/muted styles. If count is 0, show a faint teaser (`A ghost hides in every theme.`). No heavy UI.
- [ ] **Step 3:** `npm run build` + `npm run lint`. Commit `feat(boo): "Found Boo N/9" discovery indicator in Settings`.

---

## PHASE 3 — Verification

### Task 14: Full sweep

**Files:** none

- [ ] **Step 1:** Confirm `BOO_FORCE === false` in `useBooVisit.ts` (grep it). Run `npm run build` + `npm run lint` (≤ baseline). 
- [ ] **Step 2:** With `BOO_FORCE` temporarily true, `npm run dev` + `npm run screenshot` to capture each theme's scene *with Boo present*; eyeball all 9 (scene reads as art, not dots; Boo on-character; reaction fires on click). Reset FORCE to false afterward.
- [ ] **Step 3:** Reduced-motion: enable OS reduced-motion, switch through all themes — scenes quiet, **Boo never appears/animates**, no console errors.
- [ ] **Step 4:** Switch-leak: rapidly switch themes 20× — no orphan timers/listeners (each personality's `key` remount + cleanup + Boo's cleanup guard this). Confirm no growing listener count / warnings.
- [ ] **Step 5:** Commit any screenshot updates: `git add ghost-desktop/screenshots/current && git commit -m "test(boo): verification screenshots — scenes + Boo per theme"`. Then use superpowers:finishing-a-development-branch.

---

## Self-Review (against the spec)
- **Boo system (spec §2.1, §3)** → Tasks 1–3 (Boo.tsx, useBooVisit.ts, booProps.tsx, reactions.ts) — full code provided. ✔
- **Rare cadence + ~10s stay + fade (spec §3)** → Task 2 (`IDLE_BEFORE_VISIT_MS`/`VISIT_CHANCE`/`STAY_MS`, entering/idle/leaving phases). ✔
- **Eye-tracking (spec §3)** → Task 1 (gaze offset from Boo's own rect). ✔
- **Discovery persistence + "N/9" (spec §2.3, §3, success#5)** → Task 2 (localStorage) + Task 13 (Settings surface). ✔
- **Reduced-motion (spec §3, success#6)** → Task 2 gate (`hidden`) + each scene guards; verified Task 14. ✔
- **9 authored scenes + activity + comedic click (spec §4, success#1-4)** → Tasks 4–12, each with scene art + activity prop + named reaction keyframe. ✔
- **Quality bar: inline SVG, designed motion, no deps (spec §5)** → enforced in every task; foundation uses CSS keyframes/rAF only. ✔
- **Perf: one rAF, cleanup, no leaks (spec §5, success#7)** → Task 2 rAF + cleanup; Task 14 leak check. ✔
- **Rollout order (spec §6)** → Phase 0 then cosmic→night→ocean→warm→library→garden→studio→flower→vance. ✔ (Matches spec; warm pulled earlier than the spec's loose order since it's the hero gag — acceptable, still cosmic-first.)
- **Verification (spec §7)** → Phase 3. ✔

**Known scope notes (intentional):** (1) Per-theme scene SVG art is authored by the implementer to the visual language set in Phase 0 + the worked telescope/Boo examples — the plan specifies composition, motion, and the exact Boo/reaction wiring rather than pre-drawing 9 finished illustrations (that would be the implementation, not a plan). (2) `BOO_FORCE` is a dev-only switch; every task resets it to `false` before commit, and Task 14 Step 1 grep-guards it. (3) No new animation dependency — CSS keyframes + rAF only.
