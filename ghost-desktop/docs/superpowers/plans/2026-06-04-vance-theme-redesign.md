# Vance Theme System Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Vance app's flat, duplicated, dev-gated theme system with one authoritative token system, a real material/elevation layer, 9 distinct OKLCH palettes (incl. new Deep Ocean), per-theme atmosphere integrated into the chrome, and a living-gallery theme picker — all shipped un-gated.

**Architecture:** `src/lib/themes/presets.ts` is the single source of truth. `ThemeProvider` already applies every token in `CSS_VAR_MAP` as an inline CSS var on `:root` and sets `data-theme`, so inline values from `presets.ts` already win over `index.css`. Therefore: extend `ThemeTokens` with material/glass/accent2 tokens (provider auto-applies them), delete the redundant per-theme color/glass blocks from `index.css` (keeping only `:root` fallbacks + structural rules + scale tokens), and make the picker + personalities data-driven off `THEMES`/`THEME_META`. Each theme's "signature" lives in shared CSS keyed by `[data-theme]` plus its `*Personality.tsx`.

**Tech Stack:** Electron + React 18 + TypeScript (strict) + Vite. No test runner — **TypeScript (`tsc -b`) is the correctness harness** (required interface fields + exhaustive `Record<ThemeId,…>` force every theme to be complete and Ocean to be handled everywhere). Visual verification via `npm run screenshot`.

---

## Verification model (read once)

There are no unit tests in this repo and we are **not** adding a framework (respects the repo's "nothing more than asked" rule). Every task verifies with some combination of:
- **`npm run build`** → runs `tsc -b && vite build`. The type system is the guard: a missing token, a wrong `ThemeId`, or an unhandled theme fails here.
- **`npm run lint`** → `eslint .`
- **`npm run screenshot`** → existing `scripts/screenshot.js`; used to eyeball each theme. If it needs a theme argument, see Task 0.
- **Commit** after each green task.

Run all commands from `C:\Users\nikol\projects\ghost-ai\ghost-desktop`. Branch: `claude/vance-app-finish`.

---

## File Structure

**Modify**
- `src/lib/themes/presets.ts` — add token fields to `ThemeTokens` + `CSS_VAR_MAP`; add `ocean` to `ThemeId`/`THEMES`/`THEME_META`; retune all 9 palettes; theme-aware approval helper. (Watch the 500-line rule; if it exceeds, split palette objects into `presets.palettes.ts` and re-export.)
- `src/index.css` — delete redundant per-theme color blocks (64–159, 453–472, 752–786 per-theme glass) and the Library `!important` block (430–444); fix `:root` `--font-ui` fallback; add radius scale tokens + `--shadow-pop`/`--surface-raised`/`--rim-hi`/`--accent-2` consumption; refactor `.v-*` radii to scale tokens; add per-`[data-theme]` signature CSS.
- `src/components/themes/ThemePersonality.tsx` — add `ocean` case.
- `src/components/views/SettingsView.tsx` — replace the dev-gated `ThemeCard*` list + `THEME_SWATCHES` with a data-driven `<ThemeGallery>`; remove `import.meta.env.DEV` gate.
- Each `src/components/themes/personalities/*Personality.tsx` — atmosphere-in-chrome rewrite per theme (Phase 2).

**Create**
- `src/components/themes/personalities/OceanPersonality.tsx` — new Deep Ocean atmosphere.
- `src/components/themes/ThemeGallery.tsx` — the living-gallery picker (grid of live mini-previews).
- `src/components/themes/ThemeMiniPreview.tsx` — one live preview tile (used by the gallery).

---

## PHASE 0 — Foundation

### Task 0: Baseline — confirm build, lint, screenshot all work

**Files:** none (read-only baseline)

- [ ] **Step 1: Confirm clean build**

Run: `npm run build`
Expected: completes with no TypeScript errors (note any pre-existing warnings).

- [ ] **Step 2: Confirm lint baseline**

Run: `npm run lint`
Expected: record current error/warning count (so later tasks don't blame us for pre-existing issues).

- [ ] **Step 3: Learn the screenshot tool**

Run: `node scripts/screenshot.js --help` (or open `scripts/screenshot.js` to read its args)
Expected: understand how to capture the running app and whether a theme can be forced. Note the invocation for later visual checks. If it only shoots the default theme, plan to switch themes in-app via Settings before each shot.

- [ ] **Step 4: Commit a no-op marker** (skip if nothing changed) — no commit needed; proceed.

---

### Task 1: Extend `ThemeTokens` + `CSS_VAR_MAP` with material/glass/accent2 tokens

**Files:**
- Modify: `src/lib/themes/presets.ts`

- [ ] **Step 1: Add new fields to the `ThemeTokens` interface**

In `interface ThemeTokens`, after `accent: string;` add:

```ts
  /** secondary / signature accent (comet cyan, bioluminescent, cold-blue micro). */
  accent2?: string;

  /** elevation — two-layer, hue-tinted shadows + a pop level for hover. */
  shadow1: string;
  shadow2: string;
  shadowPop: string;

  /** dark-theme raised surface (nearer = lighter) + top inner highlight. */
  surfaceRaised: string;
  rimHighlight: string;

  /** glass material for FLOATING chrome only (top bar, palette, popovers). */
  glassBg: string;
  glassStrong: string;
  glassBorder: string;
  glassHi: string;
  glassLo: string;
  glassBlur: string;   // e.g. "20px"
  glassSat: string;    // e.g. "1.6"
```

- [ ] **Step 2: Add the matching entries to `CSS_VAR_MAP`**

In `CSS_VAR_MAP`, add (names match the existing `index.css` vars so deletion in Task 4 is safe):

```ts
  accent2: "--accent-2",
  shadow1: "--shadow-1",
  shadow2: "--shadow-2",
  shadowPop: "--shadow-pop",
  surfaceRaised: "--surface-raised",
  rimHighlight: "--rim-hi",
  glassBg: "--glass-bg",
  glassStrong: "--glass-strong",
  glassBorder: "--glass-border",
  glassHi: "--glass-hi",
  glassLo: "--glass-lo",
  glassBlur: "--glass-blur",
  glassSat: "--glass-sat",
```

- [ ] **Step 3: Build to see the type errors guide you**

Run: `npm run build`
Expected: FAIL — `tsc` now reports every theme token object is missing the new required fields (`shadow1`, `glassBg`, etc.). This is the harness telling us exactly what Task 2 must fill. Do not fix yet.

- [ ] **Step 4: Commit (interface only)**

```bash
git add src/lib/themes/presets.ts
git commit -m "feat(themes): add material/glass/accent2 token fields to ThemeTokens + CSS_VAR_MAP"
```
(Build is intentionally red until Task 2; that's fine for this WIP commit. If you prefer green commits, do Task 1 + Task 2 together before committing.)

---

### Task 2: Add shared token helpers + fill new tokens for all 9 themes (keeps build green)

**Files:**
- Modify: `src/lib/themes/presets.ts`

This task fills the fields added in Task 1 using shared helpers so values stay DRY and consistent. Palette *colors* are still the OLD values here — Phase 1 retunes them. We only add the new material/glass tokens now.

- [ ] **Step 1: Add shared material constants near the font constants**

```ts
// ── Shared material constants ───────────────────────────────────────────────
// Light themes: soft, hue-neutral shadows (tint per-theme in Phase 1 if desired).
const LIGHT_SHADOWS = {
  shadow1:   "0 1px 2px rgba(26,26,26,0.04), 0 4px 14px rgba(26,26,26,0.055)",
  shadow2:   "0 2px 6px rgba(26,26,26,0.06), 0 14px 44px rgba(26,26,26,0.10)",
  shadowPop: "0 8px 28px rgba(26,26,26,0.12), 0 2px 6px rgba(26,26,26,0.06)",
} as const;
const DARK_SHADOWS = {
  shadow1:   "0 1px 2px rgba(0,0,0,0.30), 0 6px 18px rgba(0,0,0,0.34)",
  shadow2:   "0 2px 8px rgba(0,0,0,0.38), 0 18px 50px rgba(0,0,0,0.46)",
  shadowPop: "0 10px 34px rgba(0,0,0,0.50), 0 2px 8px rgba(0,0,0,0.40)",
} as const;
const GLASS_BLUR = "20px";
const GLASS_SAT  = "1.6";
```

- [ ] **Step 2: Add the new fields to each of the 8 existing token objects**

For each LIGHT theme object (`vanceLight`, `libraryWarm`, `gardenSage`, `studioCoral`, `flowerPink`, `warmAmber`) append (using that theme's own surface/border/bg for glass tint — example shown for `vanceLight`, mirror per theme):

```ts
  // vanceLight:
  ...LIGHT_SHADOWS,
  surfaceRaised: "#FFFFFF", rimHighlight: "rgba(255,255,255,0.70)",
  glassBg: "rgba(255,255,255,0.55)", glassStrong: "rgba(255,255,255,0.78)",
  glassBorder: "rgba(26,26,26,0.08)", glassHi: "rgba(255,255,255,0.70)",
  glassLo: "rgba(26,26,26,0.04)", glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
```

For each DARK theme object (`nightDark`, `cosmicPurple`) append (mirror the existing `index.css` dark glass values so nothing visually changes yet):

```ts
  // nightDark:
  ...DARK_SHADOWS,
  surfaceRaised: "#1F1E1B", rimHighlight: "rgba(255,255,255,0.06)",
  glassBg: "rgba(34,33,30,0.50)", glassStrong: "rgba(42,41,37,0.72)",
  glassBorder: "rgba(255,255,255,0.10)", glassHi: "rgba(255,255,255,0.08)",
  glassLo: "rgba(0,0,0,0.18)", glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
```

(For each light theme, set `glassBg/glassStrong/glassHi` from that theme's existing `index.css` per-theme glass tint block, lines 772–776, so behavior is preserved before Phase 1.)

- [ ] **Step 3: Build green**

Run: `npm run build`
Expected: PASS — all token objects satisfy `ThemeTokens`.

- [ ] **Step 4: Commit**

```bash
git add src/lib/themes/presets.ts
git commit -m "feat(themes): fill material/glass tokens for all themes (provider-driven, values preserved)"
```

---

### Task 3: Fix the UI font + add radius scale tokens in `index.css`

**Files:**
- Modify: `src/index.css`

- [ ] **Step 1: Fix the `:root` UI-font fallback**

Replace line 100 (`--font-ui: 'Geist', system-ui, ...;`) with:

```css
  --font-ui:      'DM Sans', system-ui, -apple-system, sans-serif;
```

(Provider already sets `--font-ui` inline from `presets.ts.fontUi` = DM Sans; this fixes the static fallback + removes the phantom `'Geist'` reference. Confirm `presets.ts` `FONT_UI` is `'DM Sans', …`; if not, set it there too.)

- [ ] **Step 2: Add radius scale tokens to the `:root, [data-theme="vance"]` material block (near line 768)**

```css
  /* radius scale (collapse the old 6/8/10/12/14/16 grab-bag) */
  --r-control: 8px;
  --r-card:    12px;
  --r-overlay: 16px;
  /* hover elevation level (consumed by .v-card-pressable, gallery tiles) */
  --shadow-pop: 0 8px 28px rgba(26,26,26,0.12), 0 2px 6px rgba(26,26,26,0.06);
```

- [ ] **Step 3: Point the shared component radii at the scale**

Update these declarations to use tokens:
- `.v-card` `border-radius: 14px;` → `border-radius: var(--r-card);`
- `.v-input` `border-radius: 8px;` → `var(--r-control);`
- `.v-btn-primary` `border-radius: 8px;` → `var(--r-control);`
- `.v-btn-ghost` `border-radius: 6px;` → `var(--r-control);`
- `.v-icon-btn` `border-radius: 8px;` → `var(--r-control);` (leave `.sm`/`.lg` as-is or set 6px/`--r-control`)

- [ ] **Step 4: Build + lint + visual sanity**

Run: `npm run build && npm run lint`
Expected: PASS. Then `npm run screenshot` (default theme) — confirm body text renders in DM Sans and cards look unchanged in radius.

- [ ] **Step 5: Commit**

```bash
git add src/index.css src/lib/themes/presets.ts
git commit -m "fix(themes): real DM Sans UI font + radius scale tokens"
```

---

### Task 4: Make `presets.ts` the single source of truth — delete redundant `index.css` color/glass duplicates

**Files:**
- Modify: `src/index.css`

The provider sets all these inline per-theme; the static blocks are a conflicting second copy. Removing them eliminates divergence (e.g. Garden grey-vs-green) with zero runtime change for in-`CSS_VAR_MAP` tokens.

- [ ] **Step 1: Delete per-theme COLOR blocks**

Delete the entire blocks for `[data-theme="night"]` (106–120), `[data-theme="cosmic"]` color-only bits (121–123 keep none), `[data-theme="library"]` (125–135), `[data-theme="garden"]` (137–147), `[data-theme="studio"]` (149–159). Keep the `:root, [data-theme="vance"]` block at 64–104 as the **fallback** (it stays, but is overridden by inline vars).

Keep `--autonomy-selected-bg` for night/cosmic — re-add it as a tiny rule:
```css
[data-theme="night"], [data-theme="cosmic"] { --autonomy-selected-bg: rgba(255,255,255,0.08); }
```

- [ ] **Step 2: Delete the per-theme accent-override blocks**

Delete `[data-theme="flower"]` (453–457), `[data-theme="cosmic"]` (459–465), `[data-theme="warm"]` (467–472) — these `--border`/`--success` overrides now live in `presets.ts` tokens. (Move any value you want to keep, e.g. cosmic `--success: #5EF5A0`, into `cosmicPurple` tokens first.)

- [ ] **Step 3: Delete the per-theme static glass blocks**

Delete lines 772–786 (the `[data-theme="library/garden/studio/flower/warm"]` and `[data-theme="night"],[data-theme="cosmic"]` and `[data-theme="cosmic"]` glass-tint + dark `--shadow` overrides). These are now provider-driven from Task 2. **Keep** `--glass-blur-strong: 30px;` — move it into the `:root` material block as a static constant if it isn't already there.

- [ ] **Step 4: Keep the per-theme STRUCTURAL rules**

Do NOT delete behavioral rules that aren't pure color tokens: the `[data-theme="night"]/[cosmic"]` `.v-nav-item`/button hover safety nets (319–354, 393–406), focus-ring color (613–616), right-rail circle neutralizers (578–583), studio button hover (414–417). These stay (Phase 2 may refine them).

- [ ] **Step 5: Build + visual regression across themes**

Run: `npm run build && npm run lint`
Expected: PASS. Then switch through all 8 themes in-app and `npm run screenshot` each. Expected: **identical** to before this task (this is a pure-dedup refactor). Critically confirm Garden now matches its tokens consistently.

- [ ] **Step 6: Commit**

```bash
git add src/index.css src/lib/themes/presets.ts
git commit -m "refactor(themes): single source of truth — drop redundant per-theme CSS, provider drives all tokens"
```

---

### Task 5: Remove the Library `!important` font sledgehammer

**Files:**
- Modify: `src/index.css`

- [ ] **Step 1: Delete lines 428–444** (the `[data-theme="library"] *` font override + the `h1/h2/h3/.cormorant` escape).

- [ ] **Step 2: Build + visual check**

Run: `npm run build`
Then screenshot Library. Expected: body text may now render in the display serif everywhere — this is intentional groundwork; Library's correct serif-in-body treatment is finalized in its Phase 2 task (Task 14). Note any glaring breakage but do not re-add `!important`.

- [ ] **Step 3: Commit**

```bash
git add src/index.css
git commit -m "refactor(themes): remove Library !important font override (handled per-theme in Phase 2)"
```

---

### Task 6: Tactile interactive-state pass on shared components

**Files:**
- Modify: `src/index.css`

Replace the lazy `opacity: 0.88` hover and unify press using existing motion tokens.

- [ ] **Step 1: Upgrade primary button hover/press**

Replace `.v-btn-primary:hover { opacity: 0.88; }` (286) with:

```css
.v-btn-primary { transition: background var(--dur-1) var(--ease), transform var(--dur-1) var(--ease), box-shadow var(--dur-2) var(--ease); box-shadow: var(--shadow-1); }
.v-btn-primary:hover { transform: translateY(-1px); box-shadow: var(--shadow-pop); }
.v-btn-primary:active { transform: translateY(0) scale(0.985); box-shadow: var(--shadow-1); }
.v-btn-primary:disabled { opacity: 0.4; cursor: not-allowed; transform: none; box-shadow: none; }
```

- [ ] **Step 2: Unify the global press scale**

Keep `button:active { transform: scale(0.98); }` (365) as the single global press. Remove the conflicting `.v-press:active { transform: scale(0.97); }` (829) OR keep `.v-press` only for opted-in controls — choose `.v-press` (0.97) and let the global remain 0.98; ensure icon-btn keeps its own `scale(0.9)` (834). Document the intended scale set in a comment: global 0.98 / `.v-press` 0.97 / icon 0.9. (No code change beyond the comment if you keep current values — the goal is *intentional* not *accidental*.)

- [ ] **Step 3: Give `.v-card-pressable` a real lift**

Replace its hover (701) to add elevation:
```css
.v-card-pressable:hover { border-color: var(--border-3); background: var(--bg-3); box-shadow: var(--shadow-1); }
```

- [ ] **Step 4: Build + lint + visual**

Run: `npm run build && npm run lint`
Then screenshot Vance — confirm buttons/cards feel lifted on hover (capture a hover state if the tool supports it, else verify in `npm run dev`).

- [ ] **Step 5: Commit**

```bash
git add src/index.css
git commit -m "feat(themes): tactile hover/press/elevation on shared controls"
```

---

## PHASE 1 — Palettes (retune all 9 in `presets.ts`)

### Task 7: Add the `ocean` theme id + registrations (build-green scaffolding before palette work)

**Files:**
- Modify: `src/lib/themes/presets.ts`
- Modify: `src/components/themes/ThemePersonality.tsx`
- Create: `src/components/themes/personalities/OceanPersonality.tsx`

- [ ] **Step 1: Add `"ocean"` to the `ThemeId` union**

```ts
export type ThemeId = "vance" | "night" | "library" | "garden" | "studio" | "flower" | "cosmic" | "warm" | "ocean";
```

- [ ] **Step 2: Create a temporary `oceanDeep` token object** (final colors in Task 8; use placeholders that satisfy the type now)

```ts
const oceanDeep: ThemeTokens = {
  bg: "#07171F", bg2: "#0A2029", bg3: "#0E2A33", surface: "#0E2A33",
  ink: "#DCEEF0", ink2: "#6E97A0", ink3: "#46656D", ink4: "#2B454C",
  border: "#1B3A44", border2: "#244A55", border3: "#33606C",
  accent: "#2DD4D4", accent2: "#5EF0E0",
  ...APPROVAL_TOKENS,
  success: "#3FE0B0", successBg: "rgba(63,224,176,0.12)",
  warning: "#E6B25E", error: "#F07070",
  fontDisplay: FONT_DM_SERIF, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  ...DARK_SHADOWS,
  surfaceRaised: "#143540", rimHighlight: "rgba(94,240,224,0.08)",
  glassBg: "rgba(10,32,41,0.52)", glassStrong: "rgba(14,42,51,0.74)",
  glassBorder: "rgba(45,212,212,0.14)", glassHi: "rgba(94,240,224,0.08)",
  glassLo: "rgba(0,0,0,0.22)", glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
  patternColor: "#2DD4D4", patternOpacity: 0.16,
};
```

- [ ] **Step 3: Register in `THEMES`** (after `warm`):

```ts
  { id: "ocean", name: "Ocean", description: "Underwater, deep-focus dark.", tokens: oceanDeep },
```

- [ ] **Step 4: Add the `ocean` entry to `THEME_META`** (the `Record<ThemeId, ThemeMeta>` will fail to compile until you do):

```ts
  ocean: {
    concept: "Underwater deep-focus — calm, submerged, alive.",
    atmosphere: "Caustic light drifting down through deep teal water.",
    motion: "Slow current; gentle inertia.",
    easterEgg: "Tap a surface and a bioluminescent bloom radiates and fades.",
    motionSensitive: true,
  },
```

- [ ] **Step 5: Create `OceanPersonality.tsx`** (minimal valid component now; full atmosphere in Task 11). Use the Cosmic file as the structural template (fixed/inset/pointer-events-none/zIndex 1, `usePrefersReducedMotion`, `key` remount):

```tsx
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

export function OceanPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <div aria-hidden="true" style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1 }}>
      {/* Caustic light + bioluminescence added in Task 11 */}
      {!reduceMotion && null}
    </div>
  );
}
```

- [ ] **Step 6: Wire it into the dispatcher** (`ThemePersonality.tsx`): add the import and a `case "ocean": return <OceanPersonality key="ocean" />;`.

- [ ] **Step 7: Build green**

Run: `npm run build`
Expected: PASS — `ThemeId`, `THEME_META`, and the dispatcher switch are all exhaustive again.

- [ ] **Step 8: Commit**

```bash
git add src/lib/themes/presets.ts src/components/themes/ThemePersonality.tsx src/components/themes/personalities/OceanPersonality.tsx
git commit -m "feat(themes): register Ocean theme (scaffold) across presets, meta, dispatcher"
```

---

### Task 8: Retune all 9 palettes to the spec anchors (OKLCH-tuned, contrast-checked)

**Files:**
- Modify: `src/lib/themes/presets.ts`

Update each token object's color values to the §4 anchors from the design spec, deriving `bg2/bg3`, `ink3/ink4`, `border2/border3`, `surfaceRaised`, and the theme-aware approval set per theme. Keep all `font*` and the material/glass token *structure* from Phase 0 (retint glass to the new bg per theme).

- [ ] **Step 1: Replace `APPROVAL_TOKENS` usage with a per-theme derive helper**

Add:
```ts
// Theme-aware approval chip: derived from each theme's accent family, not a global amber.
function approvalFrom(opts: { approval: string; approvalBg: string; approvalBorder: string; approvalInk: string; approvalInk2: string }) { return opts; }
```
Then give each theme its own approval set (warm-amber stays for warm/library/studio; sage-derived for garden; teal for ocean; violet for cosmic; cool for night/vance/flower). Use values that read on that theme's bg.

- [ ] **Step 2: Rewrite each token object with the new anchors**

Apply these anchor sets (derive the in-between neutrals; hexes are tuned for AA — verify in Step 3):

```
vance   bg #FBFBFA bg2 #F2F3F4 bg3 #FFFFFF surface #FFFFFF  ink #16181C ink2 #5E6168 ink3 #93969C ink4 #C2C4C8  border #E6E8EA border2 #DADCE0 border3 #BCC0C6  accent #16181C  (no accent2)  shadow tint→#16181C
library bg #F2EAD9 bg2 #EBE0C9 bg3 #FAF4E7 surface #FBF6EB  ink #2A1D12 ink2 #6E5A45 ink3 #9C8868 ink4 #C6B79B  border #D8CBB2 border2 #C9B89A border3 #A8946F  accent #5A3A2E  display Libre Baskerville
studio  bg #EDE7DC bg2 #E4DBCB bg3 #F6F1E8 surface #FBF8F2  ink #241A0E ink2 #6E5A44 ink3 #9C886C ink4 #C5B79B  border #D4CBBC border2 #C3B6A0 border3 #A89478  accent #E2552F  display Playfair
flower  bg #F7EDF1 bg2 #F0E2EA bg3 #FCF5F9 surface #FEF8FB  ink #2A1420 ink2 #7A5068 ink3 #AA8598 ink4 #CBADBC  border #E2CCD6 border2 #D3B6C5 border3 #BC93A9  accent #B33A6E  display Cormorant
warm    bg #F2E4C9 bg2 #E9D6B0 bg3 #F8EED6 surface #FBF1DC  ink #221A0E ink2 #7A6448 ink3 #AA9068 ink4 #C9B594  border #DCC9A4 border2 #CDB78C border3 #B29A6E  accent #B5731E  display Playfair
garden  bg #E4EBE0 bg2 #D6E0CF bg3 #EEF3EA surface #EEF3EA  ink #1C2B19 ink2 #52684C ink3 #84997C ink4 #AABFA2  border #C2D0BA border2 #AFC0A4 border3 #8FA585  accent #27502A  display DM Serif
night   bg #0B0C0E bg2 #121417 bg3 #181B1F surface #16181B  ink #EAEDF2 ink2 #8A9099 ink3 #585E66 ink4 #3A3F46  border #23262B border2 #2F333A border3 #444A52  accent #EAEDF2 accent2 #7FA8D8  surfaceRaised #1C1F23 rimHighlight rgba(235,238,242,0.06)
cosmic  bg #0C0A16 bg2 #131023 bg3 #19142E surface #16122A  ink #EAE6F4 ink2 #8878B8 ink3 #564B7A ink4 #3A3358  border #2A2545 border2 #362F58 border3 #4A4170  accent #9B6AE8 accent2 #5EF0E0  surfaceRaised #1C1736 rimHighlight rgba(155,106,232,0.10)
ocean   bg #07171F bg2 #0A2029 bg3 #0E2A33 surface #0E2A33  ink #DCEEF0 ink2 #6E97A0 ink3 #46656D ink4 #2B454C  border #1B3A44 border2 #244A55 border3 #33606C  accent #2DD4D4 accent2 #5EF0E0  surfaceRaised #143540 rimHighlight rgba(94,240,224,0.08)
```

For each light theme, set `glassBg/glassStrong/glassHi` to a translucent tint of its new `surface`. For darks, set `glassBg` to a translucent tint of `bg2`.

- [ ] **Step 3: Contrast check (manual, per theme)**

For each theme verify with any contrast tool (or the formula): `ink` on `bg` ≥ 4.5:1; `ink2` on `bg` ≥ 4.5:1 (or treat as large/secondary ≥ 3:1 and keep it for ≥18px only); `accent` text/icon on `bg` ≥ 3:1. Adjust the offending L value and re-check. Record results in the commit body.

- [ ] **Step 4: Build + screenshot every theme**

Run: `npm run build && npm run lint`
Then screenshot all 9 themes. Expected: each is visibly its own room; the 5 old beige siblings are now distinct (cool-white vance, warm paper library, oat+coral studio, blush flower, golden warm, sage garden); ocean is teal; night cold; cosmic violet.

- [ ] **Step 5: Commit**

```bash
git add src/lib/themes/presets.ts
git commit -m "feat(themes): retune all 9 palettes to premium OKLCH anchors + theme-aware approval (AA verified)"
```

---

## PHASE 2 — Per-theme signatures (atmosphere-in-chrome), in priority order

Each task: (a) palette already set; (b) add the signature **material** via shared CSS keyed on `[data-theme="X"]`; (c) set the **motion temperament**; (d) wire **accent behavior**; (e) rewrite the `*Personality.tsx` so the atmosphere is layout-aware (no hardcoded `left:220`/`right:308`; use container-relative positioning or `100vw/100vh` with safe insets) and integrated; (f) keep `key` remount + reduced-motion + timer cleanup; (g) verify egg; (h) screenshot.

> **Layout-aware rule for every personality:** replace magic pixel offsets that dodge the sidebar/rail with either full-viewport coverage (the chrome sits above at higher z-index anyway) or CSS-var-driven insets. Confirm no `left: 220`, `right: 308`, `28%`-style constants remain.

### Task 9: vance — the blank canvas

**Files:** `src/index.css`, `src/components/themes/personalities/VancePersonality.tsx`

- [ ] **Step 1:** Confirm material = paper-flat: vance `.v-card` uses only `--shadow-1` on hover, never glass. Add (if missing):
```css
[data-theme="vance"] .v-card { box-shadow: none; }
[data-theme="vance"] .v-card-pressable:hover { box-shadow: var(--shadow-1); }
```
- [ ] **Step 2:** Motion = stillness; ensure no ambient loop except the breathing V-mark. In `VancePersonality.tsx`, keep ONLY the single breathing mark + the triple-click V easter egg; remove any other ambient elements.
- [ ] **Step 3:** Accent on active only — verify nav active marker + active states use `--ink` (already do).
- [ ] **Step 4:** Build + screenshot vance (chrome, a card hovered, empty state). Verify it reads "intentionally minimal," not "unfinished" (borders now visible at the new contrast).
- [ ] **Step 5:** Commit `style(themes): vance — paper-flat material, single breathing mark`.

### Task 10: night — quiet hours

**Files:** `src/index.css`, `src/components/themes/personalities/NightPersonality.tsx`

- [ ] **Step 1:** Moonlit panel edge:
```css
[data-theme="night"] .v-card,
[data-theme="night"] .v-glass { box-shadow: inset 0 1px 0 var(--rim-hi), var(--shadow-1); }
```
- [ ] **Step 2:** Focus halo using cold-white:
```css
[data-theme="night"] :where(button,[role="button"],a,input,textarea,select,[tabindex]):focus-visible { outline-color: var(--accent); box-shadow: 0 0 0 3px rgba(235,238,242,0.06); }
```
- [ ] **Step 3:** In `NightPersonality.tsx`: keep starfield but make the top region's stars subtly visible *through* the top-bar glass (raise star opacity near top, ensure top bar uses `.v-glass`). Slow transitions (~400ms). Remove "Moon removed" debris comments. Keep shooting-star egg + reduced-motion + cleanup; remove hardcoded layout offsets.
- [ ] **Step 4:** Build + screenshot night. Verify cards look lit from a low moon; stars feel part of the chrome at top.
- [ ] **Step 5:** Commit `style(themes): night — moonlit panel edges, focus halo, integrated starfield`.

### Task 11: ocean — underwater deep-focus (full atmosphere)

**Files:** `src/index.css`, `src/components/themes/personalities/OceanPersonality.tsx`

- [ ] **Step 1:** Water-panel material + caustic top light:
```css
[data-theme="ocean"] .v-card { box-shadow: inset 0 1px 0 var(--rim-hi), var(--shadow-1); }
[data-theme="ocean"] .v-glass-strong { background: var(--glass-strong); }
```
- [ ] **Step 2:** Accent behavior — aqua on active/primary; add a slow focus glow:
```css
[data-theme="ocean"] :where(button,[role="button"],a,input,textarea,select,[tabindex]):focus-visible { outline-color: var(--accent); box-shadow: 0 0 0 3px rgba(45,212,212,0.10); }
[data-theme="ocean"] .v-btn-primary { background: var(--accent); color: var(--bg); }
```
- [ ] **Step 3:** Build the full `OceanPersonality.tsx` (use Cosmic as the template): a slow `caustic` light SVG/gradient drifting from the top (subtle), 1–2 deterministic depth layers of faint particles rising slowly (like Cosmic dust but upward+teal), and the bioluminescent-bloom easter egg: a global `pointerdown` (pointer-events on a capture layer) spawns a short-lived radial glow at the click point that radiates and fades; persist "found" in `localStorage` key `vance:easter-egg-ocean-found`. Respect `usePrefersReducedMotion` (no drift/bloom under reduced motion), rAF-throttle, clear all timers on unmount, full-viewport (no magic offsets).
- [ ] **Step 4:** Build + screenshot ocean (idle + trigger a bloom). Verify it's clearly its own dark theme, not night/cosmic; bloom feels alive, not gimmicky.
- [ ] **Step 5:** Commit `feat(themes): ocean — caustic light, bioluminescent bloom atmosphere`.

### Task 12: cosmic — deep-focus dark (Liquid Glass)

**Files:** `src/index.css`, `src/components/themes/personalities/CosmicPersonality.tsx`

- [ ] **Step 1:** Floating chrome = glass the nebula refracts through. Ensure top bar / command palette / sidebar use `.v-glass`/`.v-glass-strong` under cosmic; content panel stays near-opaque (`--surface`).
- [ ] **Step 2:** Violet reaches the chrome:
```css
[data-theme="cosmic"] .v-btn-primary { background: var(--accent); color: var(--bg); }
[data-theme="cosmic"] .v-nav-item.active { background: rgba(155,106,232,0.12); color: var(--accent); }
[data-theme="cosmic"] :where(...):focus-visible { outline-color: var(--accent); box-shadow: 0 0 0 3px rgba(155,106,232,0.14); }
```
Add a slow 4s breathing glow on the active primary (reuse `.v-breath` or a bespoke keyframe), reduced-motion safe.
- [ ] **Step 3:** In `CosmicPersonality.tsx`: keep nebula/parallax/comet/constellations but remove the hardcoded `left: 220` arc offset (make it viewport-relative); ensure comet uses `accent2` cyan. Keep egg + cleanup.
- [ ] **Step 4:** Build + screenshot cosmic. Verify the UI itself feels cosmic (violet in chrome + glass), not just the wallpaper.
- [ ] **Step 5:** Commit `style(themes): cosmic — liquid-glass chrome, violet accent reaches UI`.

### Task 13: library — the long read

**Files:** `src/index.css`, `src/components/themes/personalities/LibraryPersonality.tsx`

- [ ] **Step 1:** Serif in body (the concept). Scope the display serif to reading surfaces deliberately (NOT `!important`, NOT global):
```css
[data-theme="library"] .v-empty-body,
[data-theme="library"] .reading-surface,
[data-theme="library"] p { font-family: var(--font-display); line-height: 1.7; }
```
(Adjust the selector to the actual chat/reading container class; keep UI controls in `--font-ui`.)
- [ ] **Step 2:** Paper material — faint grain + gutter inner-shadow on the reading panel:
```css
[data-theme="library"] .v-card { box-shadow: var(--shadow-1); }
```
(Grain comes from `LibraryPersonality` at low opacity ON the panel, not behind it.)
- [ ] **Step 3:** Oxblood accent reserved for active reading position/selection: `[data-theme="library"] ::selection { background: var(--accent); color: var(--surface); }`.
- [ ] **Step 4:** In `LibraryPersonality.tsx`: keep dust mote + after-dark lamp-glow but warm the *panel edges* (radial glow positioned over the reading column), not a full-screen overlay; layout-aware.
- [ ] **Step 5:** Build + screenshot library (incl. a message/reading view). Verify serif reads in body, UI chrome still sans.
- [ ] **Step 6:** Commit `style(themes): library — serif body, paper panel, oxblood selection`.

### Task 14: studio — built for making

**Files:** `src/index.css`, `src/components/themes/personalities/StudioPersonality.tsx`

- [ ] **Step 1:** Visible hairline borders are the aesthetic here:
```css
[data-theme="studio"] .v-card { border-color: var(--border-2); box-shadow: var(--shadow-1); }
```
- [ ] **Step 2:** Coral as a decisive marker on primary hover:
```css
[data-theme="studio"] .v-btn-primary { background: var(--accent); color: #fff; }
[data-theme="studio"] .v-nav-item.active { background: rgba(226,85,47,0.10); color: var(--accent); }
```
(Replace the old `#D85A30` literal hover at 414–417 with `var(--accent)`.)
- [ ] **Step 3:** Motion crisp (~150ms) — already close; ensure studio doesn't inherit slow eases.
- [ ] **Step 4:** In `StudioPersonality.tsx`: bake the dot-grid into the canvas surface (raise from 4–8% to a tasteful visible level), remove the `right: 308` offset (full-viewport, low opacity), keep paint-flick egg.
- [ ] **Step 5:** Build + screenshot studio. Verify coral is a real accent in chrome and blueprint grid is intentional.
- [ ] **Step 6:** Commit `style(themes): studio — visible drafting grid, coral marker accent`.

### Task 15: garden — calm, growing

**Files:** `src/index.css`, `src/components/themes/personalities/GardenPersonality.tsx`

- [ ] **Step 1:** Softer surfaces:
```css
[data-theme="garden"] .v-card { border-radius: 14px; box-shadow: var(--shadow-1); }
```
- [ ] **Step 2:** "Grow-in" accent — active nav marker/underline animates width from 0:
```css
[data-theme="garden"] .v-nav-item.active::before { animation: vNavMarkIn var(--dur-2) var(--ease) both; }
[data-theme="garden"] .v-nav-item.active { background: rgba(39,80,42,0.10); color: var(--accent); }
```
- [ ] **Step 3:** In `GardenPersonality.tsx`: keep falling seed-specks + cursor-sprout egg; commit to the new sage green; layout-aware; reduced-motion safe.
- [ ] **Step 4:** Build + screenshot garden. Verify it's unmistakably green now (matches swatch).
- [ ] **Step 5:** Commit `style(themes): garden — soft surfaces, grow-in accent, committed sage`.

### Task 16: flower — soft, curious

**Files:** `src/index.css`, `src/components/themes/personalities/FlowerPersonality.tsx`

- [ ] **Step 1:** Softest surfaces + pink rim-light:
```css
[data-theme="flower"] .v-card { border-radius: var(--r-card); box-shadow: var(--shadow-1); }
[data-theme="flower"] .v-nav-item.active { background: rgba(179,58,110,0.08); color: var(--accent); }
```
- [ ] **Step 2:** Magenta bloom-under-cursor on interactive hover (lightweight: a radial-gradient background that fades in on `:hover` for `.v-btn-primary`/`.v-card-pressable`).
- [ ] **Step 3:** In `FlowerPersonality.tsx`: keep petal drift + follow-cursor petal; **remove the fortune-cookie QUOTES array and corner-flower quote popups** entirely; route pink into the accent behavior instead; layout-aware; reduced-motion safe.
- [ ] **Step 4:** Build + screenshot flower. Verify accent appears in chrome and no placeholder quote text remains.
- [ ] **Step 5:** Commit `style(themes): flower — magenta accent in chrome, removed fortune-cookie copy`.

### Task 17: warm — late afternoon

**Files:** `src/index.css`, `src/components/themes/personalities/WarmPersonality.tsx`

- [ ] **Step 1:** Golden-hour surfaces — faint warm top→bottom gradient + soft long low-angle shadow:
```css
[data-theme="warm"] .v-card { background: linear-gradient(180deg, color-mix(in oklab, var(--surface) 100%, white 3%), var(--surface)); box-shadow: 0 6px 20px rgba(181,115,30,0.10); }
[data-theme="warm"] .v-nav-item.active { background: rgba(181,115,30,0.10); color: var(--accent); }
```
- [ ] **Step 2:** Accent warms on interaction (hover nudges amber→gold; e.g. `:hover { filter: saturate(1.1) brightness(1.05); }` on primary).
- [ ] **Step 3:** In `WarmPersonality.tsx`: strengthen the light-ray opacity so it's perceptible; keep the time-of-day egg; layout-aware.
- [ ] **Step 4:** Build + screenshot warm. Verify it's genuinely hot/golden, clearly not library.
- [ ] **Step 5:** Commit `style(themes): warm — golden-hour surfaces + warming accent`.

---

## PHASE 3 — Living Gallery picker + un-gate

### Task 18: Build `ThemeMiniPreview` (one live tile)

**Files:** Create `src/components/themes/ThemeMiniPreview.tsx`

- [ ] **Step 1:** Implement a tile that renders mini-chrome using a given theme's tokens. It must NOT change the global theme — apply the theme's tokens as **inline CSS vars on the tile's root element** (import `getThemeById`, `CSS_VAR_MAP`, map tokens → style object), so the preview is self-contained.

```tsx
import type { ReactElement, CSSProperties } from "react";
import { getThemeById, CSS_VAR_MAP, type ThemeId, type ThemeTokens } from "../../lib/themes/presets";

function tokenVars(id: ThemeId): CSSProperties {
  const t = getThemeById(id).tokens;
  const style: Record<string, string> = {};
  (Object.keys(CSS_VAR_MAP) as (keyof ThemeTokens)[]).forEach((k) => {
    const v = t[k]; if (v != null) style[CSS_VAR_MAP[k]] = String(v);
  });
  return style as CSSProperties;
}

export function ThemeMiniPreview({ id }: { id: ThemeId }): ReactElement {
  return (
    <div style={{ ...tokenVars(id), background: "var(--bg)", borderRadius: "var(--r-card)", overflow: "hidden" }}>
      {/* sidebar sliver + a card + an accent control + name/concept */}
      <div style={{ display: "flex", height: 96 }}>
        <div style={{ width: 26, background: "var(--bg-2)" }} />
        <div style={{ flex: 1, padding: 10 }}>
          <div style={{ background: "var(--surface)", boxShadow: "var(--shadow-1)", borderRadius: "var(--r-control)", height: 30, marginBottom: 8 }} />
          <span style={{ display: "inline-block", padding: "3px 9px", borderRadius: 6, background: "var(--accent)", color: "var(--bg)", fontSize: 9, fontWeight: 600 }}>Run</span>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2:** Build green. Run: `npm run build`. Expected: PASS.
- [ ] **Step 3:** Commit `feat(themes): ThemeMiniPreview self-contained live tile`.

### Task 19: Build `ThemeGallery` (grid grouped Light/Dark)

**Files:** Create `src/components/themes/ThemeGallery.tsx`

- [ ] **Step 1:** Implement a data-driven gallery. Props: `{ activeId: ThemeId; onPick: (id: ThemeId) => void }`. Group ids: light `["vance","library","studio","flower","warm","garden"]`, dark `["night","cosmic","ocean"]`. For each, render a button wrapping `<ThemeMiniPreview id>` + `THEME_META[id].concept`. Selected gets an accent ring + check; hover reveals `THEME_META[id].atmosphere`; keyboard: tiles are real `<button>`s (Enter/Space fire `onPick`), arrow-key roving optional. Cap any per-tile animation; tiles are static previews (no live atmosphere loop in v1 to protect perf — note this is the YAGNI choice).

```tsx
import type { ReactElement } from "react";
import { THEMES, THEME_META, type ThemeId } from "../../lib/themes/presets";
import { ThemeMiniPreview } from "./ThemeMiniPreview";

const GROUPS: { label: string; ids: ThemeId[] }[] = [
  { label: "Light", ids: ["vance","library","studio","flower","warm","garden"] },
  { label: "Dark",  ids: ["night","cosmic","ocean"] },
];

export function ThemeGallery({ activeId, onPick }: { activeId: ThemeId; onPick: (id: ThemeId) => void }): ReactElement {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {GROUPS.map((g) => (
        <section key={g.label}>
          <div className="v-nav-section">{g.label}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px,1fr))", gap: 12 }}>
            {g.ids.map((id) => {
              const meta = THEME_META[id];
              const name = THEMES.find((t) => t.id === id)?.name ?? id;
              const active = id === activeId;
              return (
                <button key={id} onClick={() => onPick(id)} aria-pressed={active}
                  title={meta.atmosphere}
                  style={{ textAlign: "left", padding: 0, border: active ? "2px solid var(--accent)" : "0.5px solid var(--border)", borderRadius: "calc(var(--r-card) + 2px)", background: "transparent", cursor: "pointer", boxShadow: active ? "var(--shadow-pop)" : "var(--shadow-1)" }}
                  className="v-press">
                  <ThemeMiniPreview id={id} />
                  <div style={{ padding: "8px 10px 10px" }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>{name}{active ? " ✓" : ""}</div>
                    <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{meta.concept}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
```

- [ ] **Step 2:** Build green. Run: `npm run build`.
- [ ] **Step 3:** Commit `feat(themes): ThemeGallery living picker (grouped, data-driven)`.

### Task 20: Swap the gallery into Settings + remove the dev gate and dead code

**Files:** Modify `src/components/views/SettingsView.tsx`

- [ ] **Step 1:** In the `Personalization` component (around 180–196), replace the entire theme-card block (the `ThemeCardVance` + the `import.meta.env.DEV && (...)` group) with:

```tsx
<ThemeGallery activeId={activeId} onPick={onPick} />
```
Add `import { ThemeGallery } from "../../themes/ThemeGallery";` (fix the relative path to match the file location).

- [ ] **Step 2:** Delete the now-dead `THEME_SWATCHES` const (888–~903) and ALL `ThemeCard*` functions (927–~1070). Remove the now-unused `THEME_META` import only if nothing else uses it (the gallery imports its own).

- [ ] **Step 3:** Build + lint. Run: `npm run build && npm run lint`. Expected: PASS, no unused-symbol errors.

- [ ] **Step 4:** Run the app, open Settings → Personalization. Verify all 9 themes show as live tiles, grouped Light/Dark, clicking applies + persists, selection ring shows, keyboard works.

- [ ] **Step 5:** Commit `feat(themes): living gallery in Settings; un-gate all 9 themes; remove dead ThemeCard code`.

### Task 21: Update stale "monochrome-only" comments/docs

**Files:** `src/components/views/SettingsView.tsx`, `src/index.css` (comment at ~600–604), any `THEME_*` doc comments

- [ ] **Step 1:** Replace comments asserting "ships monochrome-only" / "non-Vance themes are dev-only" with the new reality (9 shipped themes). No behavior change.
- [ ] **Step 2:** Build. Commit `docs(themes): update comments to reflect 9 shipped themes`.

---

## PHASE 4 — Verification

### Task 22: Full sweep

**Files:** none (verification)

- [ ] **Step 1: Build + lint clean**

Run: `npm run build && npm run lint`
Expected: PASS, lint count ≤ the Task 0 baseline.

- [ ] **Step 2: Screenshot every theme**

Switch through all 9 in Settings and `npm run screenshot` each (chrome + a card + composer + the gallery). Save to a scratch folder. Confirm: each distinct; atmosphere integrated; with the personality conceptually "off" each is still identifiable by palette+material.

- [ ] **Step 3: Reduced-motion pass**

Enable OS reduced-motion; switch through all themes. Expected: all atmospheres quiet, no functionality lost, no console errors.

- [ ] **Step 4: Switch-leak check**

Rapidly switch themes 20× (incl. ocean). Expected: no orphaned timers/listeners (the `key` remount guards this) — confirm via no growing interval count / no console warnings.

- [ ] **Step 5: Picker a11y**

Keyboard-only: Tab to gallery, arrow/Tab between tiles, Enter to select. Expected: focus ring visible, selection applies, `aria-pressed` correct.

- [ ] **Step 6: Final commit / branch ready**

```bash
git add -A && git commit -m "test(themes): full verification sweep — 9 themes, a11y, reduced-motion, no leaks"
```
Then use superpowers:finishing-a-development-branch to decide merge/PR.

---

## Self-Review (completed against the spec)

- **Spec §3.1 single source of truth** → Tasks 4, 20 (delete dupes, gallery off `THEMES`). ✔
- **§3.2 new tokens** → Tasks 1–2. ✔
- **§3.3 scale tokens (radius/type/spacing/motion)** → Task 3 (radius + reuse existing `--ease`/`--dur`); type/spacing applied per-theme in Phase 2 where it matters (noted; not a separate global refactor to avoid churn). ✔ (Partial-by-design: spacing is left to component-level Phase 2 touches.)
- **§3.4 font fix** → Task 3. ✔
- **§3.5 OKLCH + AA** → Task 8 (anchors + contrast check). ✔
- **§4 palettes** → Task 8. ✔
- **§5 per-theme signatures + atmosphere-in-chrome + remove magic offsets + remove fortune-cookie copy** → Tasks 9–17 (esp. 16). ✔
- **§6 living gallery** → Tasks 18–20. ✔
- **§7 un-gate + Ocean everywhere** → Tasks 7, 20, 21. ✔
- **§8 rollout order** → Phases mirror it; Phase 2 order vance→night→ocean→cosmic→library→studio→garden→flower→warm. ✔
- **§9 verification** → Phase 4. ✔
- **Type-harness note:** required `ThemeTokens` fields + `Record<ThemeId,…>` `THEME_META` + exhaustive dispatcher switch make `tsc` fail on any incompleteness — substitutes for unit tests. ✔

**Known scope notes (intentional):** (1) No test framework added — `tsc`+screenshots are the harness, per repo rules. (2) Gallery tiles are static previews in v1 (live in-tile atmosphere deferred for perf/YAGNI; the spec's hover-live-preview is a noted nice-to-have, not built). (3) Type-scale/spacing tokens are applied where they pay off (Phase 2) rather than a risky global typographic refactor.
