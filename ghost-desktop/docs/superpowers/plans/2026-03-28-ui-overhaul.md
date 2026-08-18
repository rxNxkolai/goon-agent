# Ghost AI Desktop UI Overhaul — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete visual and UX overhaul of the Ghost AI desktop app to achieve premium Apple/Vercel-quality liquid glass design.

**Architecture:** Pure visual overhaul — no props, hooks, state, or logic changes. All styling via Tailwind CSS classes referencing CSS custom properties from index.css. Foundation tokens first, then components bottom-up, then views.

**Tech Stack:** React + TypeScript + Tailwind CSS v4 (with `@theme` syntax in index.css)

**Design Spec:** `ghost-ai/ghost-desktop/docs/superpowers/specs/2026-03-28-ui-overhaul-build-prompt.md`

---

## File Map

All files live under `ghost-ai/ghost-desktop/src/`. No new files are created. Every file below is modified in-place.

| Phase | File | Lines | What changes |
|-------|------|-------|--------------|
| 1 | `index.css` | 670 | Design tokens, typography scale, spacing scale, shadows, glass utilities, animations, themes |
| 2 | `components/ui/Button.tsx` | 53 | Variant classes, sizes, focus/hover/active states, press animation |
| 2 | `components/ui/Card.tsx` | 43 | Radius, shadows, interactive hover, variant backgrounds |
| 2 | `components/ui/Badge.tsx` | 41 | Pill shape, tighter padding, border definition, dot pulse |
| 2 | `components/ui/Input.tsx` | 38 | Glass bg, focus glow ring, border transitions, placeholder styling |
| 2 | `components/ui/Toast.tsx` | 107 | Top-center position, glass-strong bg, slide animation, status bar |
| 2 | `components/ui/Tooltip.tsx` | 55 | Solid dark bg, tighter padding, shadow-md |
| 2 | `components/ui/Skeleton.tsx` | 54 | Slower shimmer, lighter base color |
| 2 | `components/ui/EmptyState.tsx` | 25 | Larger ghost mark, better spacing, fade-in animation |
| 2 | `components/ui/GlassPanel.tsx` | 29 | Refined glass tiers |
| 2 | `components/ui/ErrorBoundary.tsx` | 36 | Better error card styling |
| 3 | `components/layout/AppShell.tsx` | 41 | Inner shadow, refined ambient gradient |
| 3 | `components/layout/Sidebar.tsx` | 286 | Status pill, nav active/hover states, profile ring, brand glow |
| 3 | `components/layout/ViewHeader.tsx` | 20 | Glass bg with blur, gradient bottom border, typography tokens |
| 4 | `components/views/WorkspaceView.tsx` | 1005 | Welcome state, messages, composer, tool/plan/approval/clarify cards, task rail, model picker |
| 4 | `components/ToolResultCard.tsx` | 145 | Status dot size, typography, expanded view styling |
| 5 | `components/views/LaunchScreen.tsx` | 62 | Animation timing refinement |
| 5 | `components/views/AuthScreen.tsx` | 172 | Card styling, input spacing, brand section, ambient glow |
| 5 | `components/views/OnboardingScreen.tsx` | 335 | Progress bar, step cards, use case grid, theme preview |
| 6 | `components/views/SettingsView.tsx` | 449 | Tab sidebar, content cards, setting rows, provider/model selection |
| 6 | `components/views/PersonalizationView.tsx` | 127 | Section cards, setting rows, toggle/select controls |
| 6 | `components/views/TasksView.tsx` | 73 | Stats grid, task items, empty state |
| 6 | `components/views/ActivityView.tsx` | 84 | Timeline, colored dots, stagger animation |
| 6 | `components/views/AccountsView.tsx` | 105 | Integration cards, action buttons |
| 6 | `components/views/AccountView.tsx` | 117 | Profile cards, avatar, session/plan cards |

---

## Phase 1: Design System Foundation

### Task 1: Overhaul index.css design tokens and utilities

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/index.css` (all 670 lines)

**IMPORTANT:** Read the full design spec at `ghost-ai/ghost-desktop/docs/superpowers/specs/2026-03-28-ui-overhaul-build-prompt.md` first. The "DESIGN SYSTEM OVERHAUL" section contains all the token values and requirements.

- [ ] **Step 1: Read the entire current index.css**

Read `ghost-ai/ghost-desktop/src/index.css` to understand the full structure.

- [ ] **Step 2: Overhaul the @theme block — color tokens**

In the `@theme { }` block, update:

**Core palette** — warmer charcoal, not cold gray:
```css
--color-ghost-bg: #0c0c11;
--color-ghost-bg-secondary: #111117;
--color-ghost-surface: rgba(255, 255, 255, 0.032);
--color-ghost-raised: rgba(255, 255, 255, 0.058);
--color-ghost-hover: rgba(255, 255, 255, 0.078);
--color-ghost-active: rgba(255, 255, 255, 0.098);
```

**Glass surfaces** — better tiered depth:
```css
--color-ghost-glass: rgba(255, 255, 255, 0.042);
--color-ghost-glass-hover: rgba(255, 255, 255, 0.068);
--color-ghost-glass-strong: rgba(255, 255, 255, 0.08);
--color-ghost-glass-edge: rgba(255, 255, 255, 0.07);
```

**Text** — warmer whites:
```css
--color-ghost-text: #ededf0;
--color-ghost-secondary: rgba(255, 255, 255, 0.55);
--color-ghost-muted: rgba(255, 255, 255, 0.35);
```

**Accent** — slightly warmer sky blue:
```css
--color-ghost-accent: #7ab8ff;
--color-ghost-accent-hover: #92c6ff;
--color-ghost-accent-subtle: rgba(122, 184, 255, 0.10);
--color-ghost-accent-glow: rgba(122, 184, 255, 0.06);
```

Keep status colors, borders as-is (they work well).

**Shadows** — richer layered composites:
```css
--shadow-ghost-sm: 0 1px 2px rgba(0, 0, 0, 0.24), 0 0 0 1px rgba(255, 255, 255, 0.035);
--shadow-ghost-md: 0 4px 12px rgba(0, 0, 0, 0.28), 0 1px 3px rgba(0, 0, 0, 0.18), 0 0 0 1px rgba(255, 255, 255, 0.04);
--shadow-ghost-lg: 0 12px 40px rgba(0, 0, 0, 0.4), 0 4px 12px rgba(0, 0, 0, 0.24), 0 0 0 1px rgba(255, 255, 255, 0.05);
--shadow-ghost-glow: 0 0 0 1px rgba(122, 184, 255, 0.18), 0 0 16px rgba(122, 184, 255, 0.10);
```

- [ ] **Step 3: Add typography, spacing, and weight tokens to @theme**

Add these inside the existing `@theme { }` block, after the radius tokens:

```css
/* ---- Typography scale ---- */
--font-size-xs: 11px;
--font-size-sm: 12px;
--font-size-base: 13px;
--font-size-md: 14px;
--font-size-lg: 16px;
--font-size-xl: 18px;
--font-size-2xl: 22px;
--font-size-3xl: 28px;

--font-weight-normal: 400;
--font-weight-medium: 500;
--font-weight-semibold: 600;

--leading-tight: 1.3;
--leading-normal: 1.5;
--leading-relaxed: 1.6;

/* ---- Spacing scale ---- */
--space-1: 4px;
--space-2: 8px;
--space-3: 12px;
--space-4: 16px;
--space-5: 20px;
--space-6: 24px;
--space-8: 32px;
--space-10: 40px;
--space-12: 48px;
```

- [ ] **Step 4: Refine glass utility classes**

Update the glass utility classes section:

```css
.glass {
  background: var(--color-ghost-glass);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
  border: 1px solid var(--color-ghost-glass-edge);
}

.glass-strong {
  background: var(--color-ghost-glass-strong);
  backdrop-filter: blur(30px) saturate(160%);
  -webkit-backdrop-filter: blur(30px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.11);
}

.glass-surface {
  background: linear-gradient(
    135deg,
    rgba(255, 255, 255, 0.045) 0%,
    rgba(255, 255, 255, 0.015) 100%
  );
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid var(--color-ghost-border-subtle);
}

.glass-highlight {
  position: relative;
}
.glass-highlight::before {
  content: '';
  position: absolute;
  top: 0;
  left: 8%;
  right: 8%;
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(255, 255, 255, 0.09) 30%,
    rgba(255, 255, 255, 0.14) 50%,
    rgba(255, 255, 255, 0.09) 70%,
    transparent 100%
  );
  border-radius: 1px;
  pointer-events: none;
  transition: opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}
*:hover > .glass-highlight::before,
.glass-highlight:hover::before {
  opacity: 1.3;
}
```

- [ ] **Step 5: Refine animations**

Update existing animations and add new ones:

```css
/* ghostFadeIn — increase translateY */
@keyframes ghostFadeIn {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: translateY(0); }
}

/* ghostPulse — smoother range */
@keyframes ghostPulse {
  0%, 100% { opacity: 1; }
  50%      { opacity: 0.6; }
}

/* ghost-stagger — extend to 12 children */
.ghost-stagger > *:nth-child(9)  { animation-delay: 320ms; }
.ghost-stagger > *:nth-child(10) { animation-delay: 360ms; }
.ghost-stagger > *:nth-child(11) { animation-delay: 400ms; }
.ghost-stagger > *:nth-child(12) { animation-delay: 440ms; }

/* ghost-lift — refined */
.ghost-lift {
  transition: transform 0.2s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}
.ghost-lift:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
}
.ghost-lift:active {
  transform: translateY(0);
}

/* ghostGlow — more subtle */
@keyframes ghostGlow {
  0%, 100% { box-shadow: 0 0 0 0 rgba(122, 184, 255, 0); }
  50%      { box-shadow: 0 0 0 3px rgba(122, 184, 255, 0.10); }
}

/* NEW: ghost-button-press */
.ghost-button-press:active {
  transform: scale(0.96);
  transition: transform 0.1s cubic-bezier(0.4, 0, 0.2, 1);
}

/* NEW: ghost-expand */
.ghost-expand {
  transition: max-height 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  overflow: hidden;
}

/* Shimmer — slower */
@keyframes ghostShimmer {
  0%   { left: -100%; }
  100% { left: 200%; }
}
.ghost-shimmer::after {
  animation: ghostShimmer 3s infinite;
}
```

- [ ] **Step 6: Refine light theme tokens**

Update `.ghost-theme-light` overrides:

```css
.ghost-theme-light {
  color-scheme: light;
  --color-ghost-bg: #f7f8fa;
  --color-ghost-bg-secondary: #f0f1f4;
  --color-ghost-surface: rgba(0, 0, 0, 0.018);
  --color-ghost-raised: rgba(0, 0, 0, 0.035);
  --color-ghost-hover: rgba(0, 0, 0, 0.05);
  --color-ghost-active: rgba(0, 0, 0, 0.07);

  --color-ghost-glass: rgba(255, 255, 255, 0.72);
  --color-ghost-glass-hover: rgba(255, 255, 255, 0.85);
  --color-ghost-glass-strong: rgba(255, 255, 255, 0.92);
  --color-ghost-glass-edge: rgba(0, 0, 0, 0.06);

  --color-ghost-border: rgba(0, 0, 0, 0.09);
  --color-ghost-border-subtle: rgba(0, 0, 0, 0.05);
  --color-ghost-border-hover: rgba(0, 0, 0, 0.14);
  --color-ghost-border-focus: #2563eb;

  --color-ghost-text: #1a1a1e;
  --color-ghost-secondary: rgba(0, 0, 0, 0.52);
  --color-ghost-muted: rgba(0, 0, 0, 0.34);

  --color-ghost-accent: #2563eb;
  --color-ghost-accent-hover: #3b82f6;
  --color-ghost-accent-subtle: rgba(37, 99, 235, 0.08);
  --color-ghost-accent-glow: rgba(37, 99, 235, 0.05);

  --color-ghost-success: #16a34a;
  --color-ghost-success-bg: rgba(22, 163, 74, 0.07);
  --color-ghost-warning: #d97706;
  --color-ghost-warning-bg: rgba(217, 119, 6, 0.07);
  --color-ghost-danger: #dc2626;
  --color-ghost-danger-bg: rgba(220, 38, 38, 0.07);
  --color-ghost-info: #2563eb;
  --color-ghost-info-bg: rgba(37, 99, 235, 0.06);
}
```

- [ ] **Step 7: Verify the app still loads**

Run: `cd ghost-ai/ghost-desktop && npx vite build --mode development 2>&1 | tail -5`

Expected: Build completes without errors. No missing token references.

- [ ] **Step 8: Commit**

```bash
git add ghost-ai/ghost-desktop/src/index.css
git commit -m "style: overhaul design system tokens, typography scale, spacing, animations, and glass utilities"
```

---

## Phase 2: UI Primitives

### Task 2: Overhaul Button component

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/ui/Button.tsx`

- [ ] **Step 1: Read the current Button.tsx**

Read `ghost-ai/ghost-desktop/src/components/ui/Button.tsx`.

- [ ] **Step 2: Update variant classes and add press animation**

Replace the VARIANT_CLASSES, SIZE_CLASSES, and button className with:

```tsx
const VARIANT_CLASSES: Record<string, string> = {
  primary:
    "bg-ghost-accent/[.88] text-white hover:bg-ghost-accent hover:shadow-[0_0_20px_rgba(122,184,255,0.12)] active:bg-ghost-accent/80 shadow-[0_1px_10px_rgba(122,184,255,0.18)]",
  secondary:
    "bg-ghost-glass-strong text-ghost-text border border-ghost-border hover:bg-ghost-hover hover:border-ghost-border-hover active:bg-ghost-active",
  ghost:
    "bg-transparent text-ghost-secondary hover:text-ghost-text hover:bg-ghost-glass-hover active:bg-ghost-glass-strong",
  danger:
    "bg-ghost-danger/10 text-ghost-danger border border-ghost-danger/20 hover:bg-ghost-danger/[.18] active:bg-ghost-danger/25",
  icon:
    "bg-transparent text-ghost-muted hover:text-ghost-text hover:bg-ghost-glass-hover active:bg-ghost-glass-strong",
};

const SIZE_CLASSES: Record<string, string> = {
  sm: "text-[length:var(--font-size-xs)] px-3 py-1.5 rounded-[var(--radius-ghost-sm)] gap-1.5",
  md: "text-[length:var(--font-size-base)] px-4 py-2 rounded-[var(--radius-ghost-md)] gap-2",
  lg: "text-[length:var(--font-size-base)] px-5 py-2.5 rounded-[var(--radius-ghost-md)] gap-2",
};
```

Update the button element className to include `ghost-button-press`:

```tsx
className={`inline-flex items-center justify-center font-medium ghost-transition cursor-pointer border-0 ghost-button-press focus-visible:outline-2 focus-visible:outline-ghost-accent focus-visible:outline-offset-2 ${VARIANT_CLASSES[variant]} ${sizeClass} ${
  disabled ? "opacity-35 cursor-not-allowed pointer-events-none" : ""
} ${className}`}
```

(Remove the old `active:scale-[0.97]` since `ghost-button-press` handles it now.)

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/ui/Button.tsx
git commit -m "style: refine Button with press animation, glow on primary, token-based sizing"
```

### Task 3: Overhaul Card component

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/ui/Card.tsx`

- [ ] **Step 1: Read the current Card.tsx**

Read `ghost-ai/ghost-desktop/src/components/ui/Card.tsx`.

- [ ] **Step 2: Update Card styling**

Update VARIANT_CLASSES and PADDING_CLASSES, and change border-radius to radius-lg:

```tsx
const VARIANT_CLASSES: Record<string, string> = {
  default: "glass-surface glass-highlight shadow-[var(--shadow-ghost-sm)]",
  raised: "glass-strong glass-highlight shadow-[var(--shadow-ghost-md)]",
  accent: "bg-ghost-accent-subtle border-ghost-accent/[.15]",
  warning: "bg-ghost-warning-bg border-ghost-warning/[.18]",
  danger: "bg-ghost-danger-bg border-ghost-danger/[.18]",
};

const PADDING_CLASSES: Record<string, string> = {
  sm: "p-[var(--space-4)]",
  md: "p-[var(--space-5)]",
  lg: "p-[var(--space-6)]",
};
```

Update the outer div className:

```tsx
className={`rounded-[var(--radius-ghost-lg)] border border-ghost-border-subtle ${VARIANT_CLASSES[variant]} ${PADDING_CLASSES[padding]} ${
  interactive ? "ghost-transition hover:border-ghost-border-hover hover:shadow-[var(--shadow-ghost-md)] hover:-translate-y-0.5 cursor-pointer" : ""
} ${className}`}
```

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/ui/Card.tsx
git commit -m "style: refine Card with radius-lg, spacing tokens, interactive hover lift"
```

### Task 4: Overhaul Badge component

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/ui/Badge.tsx`

- [ ] **Step 1: Read the current Badge.tsx**

Read `ghost-ai/ghost-desktop/src/components/ui/Badge.tsx`.

- [ ] **Step 2: Update Badge to pill shape with borders**

Update variant classes to add subtle borders, make pill-shaped (rounded-full), and add pulse to active dots:

The key changes:
- `rounded-lg` → `rounded-full` for pill shape
- Add `border` with variant-matching color at low opacity
- Active variant dots (success, info) get `ghost-glow` animation class
- Tighter padding: sm = `px-2 py-0.5`, md = `px-2.5 py-0.5`

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/ui/Badge.tsx
git commit -m "style: Badge pill shape, variant borders, active dot pulse"
```

### Task 5: Overhaul Input component

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/ui/Input.tsx`

- [ ] **Step 1: Read the current Input.tsx**

Read `ghost-ai/ghost-desktop/src/components/ui/Input.tsx`.

- [ ] **Step 2: Refine Input styling**

Update base classes:
- Background: `bg-ghost-glass` for default variant
- Border: `border-ghost-border-subtle` at rest → `border-ghost-border` on hover → `border-ghost-accent` on focus
- Focus: `focus:shadow-[0_0_0_3px_rgba(122,184,255,0.10)]`
- Padding: `px-4 py-3` for standard
- Border-radius: `rounded-[var(--radius-ghost-md)]`
- Transition: `ghost-transition` class
- Placeholder: `placeholder:text-ghost-muted`

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/ui/Input.tsx
git commit -m "style: Input glass bg, focus glow ring, border transitions"
```

### Task 6: Overhaul Toast, Tooltip, Skeleton, EmptyState, GlassPanel, ErrorBoundary

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/ui/Toast.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/ui/Tooltip.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/ui/Skeleton.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/ui/EmptyState.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/ui/GlassPanel.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/ui/ErrorBoundary.tsx`

- [ ] **Step 1: Read all six files**

Read each file listed above.

- [ ] **Step 2: Update Toast**

Key changes:
- Position: Change from `top-4 right-4` to `top-4 left-1/2 -translate-x-1/2` for center-top
- Background: `glass-strong` with strong blur
- Add a 4px-wide left status bar (variant color, full height)
- Animation: `ghost-slide-up` (but entering from top — negate translateY in a custom animation `ghostSlideDown`)
- Add to index.css a new `ghostSlideDown` keyframe:
```css
@keyframes ghostSlideDown {
  from { opacity: 0; transform: translateX(-50%) translateY(-12px); }
  to   { opacity: 1; transform: translateX(-50%) translateY(0); }
}
```

- [ ] **Step 3: Update Tooltip**

Key changes:
- Background: `bg-ghost-bg-secondary` (solid, not glass — readability)
- Padding: `px-3 py-1.5`
- Radius: `rounded-[var(--radius-ghost-sm)]`
- Shadow: `shadow-[var(--shadow-ghost-md)]`
- Max-width: `max-w-[200px]`
- Font: `text-[length:var(--font-size-xs)]`

- [ ] **Step 4: Update Skeleton**

Key changes:
- Base shimmer color: Increase background opacity slightly (e.g., `bg-white/[.06]` instead of `bg-white/[.04]`)
- Shimmer speed: Already updated in index.css (3s)

- [ ] **Step 5: Update EmptyState**

Key changes:
- Ghost mark: `w-12 h-12 opacity-[0.15]` (larger, slightly more visible)
- Title: `text-[length:var(--font-size-md)] text-ghost-secondary`
- Description: `text-[length:var(--font-size-sm)] text-ghost-muted`
- Add `ghost-fade-in` animation on the wrapper
- Center: `flex flex-col items-center justify-center` with generous gap

- [ ] **Step 6: Update GlassPanel**

Minimal: ensure it references the refined glass utility classes correctly. No major changes needed.

- [ ] **Step 7: Update ErrorBoundary**

Key changes:
- Error card: glass-strong background, rounded-[var(--radius-ghost-lg)]
- Error text: monospace in a rounded container with ghost-bg background
- Reload button: Use primary variant styling

- [ ] **Step 8: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/ui/Toast.tsx ghost-ai/ghost-desktop/src/components/ui/Tooltip.tsx ghost-ai/ghost-desktop/src/components/ui/Skeleton.tsx ghost-ai/ghost-desktop/src/components/ui/EmptyState.tsx ghost-ai/ghost-desktop/src/components/ui/GlassPanel.tsx ghost-ai/ghost-desktop/src/components/ui/ErrorBoundary.tsx ghost-ai/ghost-desktop/src/index.css
git commit -m "style: overhaul Toast, Tooltip, Skeleton, EmptyState, GlassPanel, ErrorBoundary"
```

---

## Phase 3: Layout Components

### Task 7: Overhaul AppShell

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/layout/AppShell.tsx`

- [ ] **Step 1: Read AppShell.tsx**

Read `ghost-ai/ghost-desktop/src/components/layout/AppShell.tsx`.

- [ ] **Step 2: Add inner shadow and refine ambient gradient**

Key changes:
- Main content area: Add `shadow-[inset_1px_0_0_rgba(255,255,255,0.02)]` for depth from sidebar
- Sidebar border: Should feel like a glass edge — ensure `border-ghost-border-subtle` is used, not `border-ghost-border`

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/layout/AppShell.tsx
git commit -m "style: AppShell inner shadow, glass-edge sidebar border"
```

### Task 8: Overhaul Sidebar

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/layout/Sidebar.tsx`

- [ ] **Step 1: Read Sidebar.tsx**

Read `ghost-ai/ghost-desktop/src/components/layout/Sidebar.tsx`.

- [ ] **Step 2: Redesign status section**

Merge the status bar and model indicator into a single compact status pill:
- Single glass container with connection status, autonomy mode, and model name
- More compact layout, tighter text
- The model indicator becomes part of the status row when expanded, hidden when collapsed

- [ ] **Step 3: Refine navigation items**

- Active state: `bg-ghost-accent-subtle` (accent at 8-10% opacity) instead of `bg-ghost-glass-strong`
- Active accent bar: `w-[4px]` (wider from 3px) + add `shadow-[0_0_4px_rgba(122,184,255,0.2)]` for glow
- Icon opacity: `opacity-60` at rest → `opacity-100` on hover/active (add `ghost-transition`)
- Section dividers: Keep `pt-5 pb-1.5` spacing

- [ ] **Step 4: Refine brand and profile sections**

- Brand: Add `hover:shadow-[0_0_12px_rgba(122,184,255,0.08)]` on the ghost mark img
- Profile avatar: Add `ring-2 ring-transparent hover:ring-ghost-accent/20` for hover ring effect
- Profile button: Add glass-hover background on hover

- [ ] **Step 5: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/layout/Sidebar.tsx
git commit -m "style: Sidebar status pill, nav accent glow, brand hover, profile ring"
```

### Task 9: Overhaul ViewHeader

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/layout/ViewHeader.tsx`

- [ ] **Step 1: Read ViewHeader.tsx**

Read `ghost-ai/ghost-desktop/src/components/layout/ViewHeader.tsx`.

- [ ] **Step 2: Add glass background and gradient border**

Key changes:
- Background: `glass` class (frosted) + `backdrop-blur-lg` for sticky elevated feel
- Title: `text-[length:var(--font-size-lg)] font-semibold`
- Subtitle: `text-[length:var(--font-size-sm)] text-ghost-secondary`
- Bottom border: Replace solid border with a gradient that fades at edges:
```tsx
<div className="absolute bottom-0 left-[5%] right-[5%] h-px bg-gradient-to-r from-transparent via-ghost-border to-transparent" />
```
- Add `relative` to the wrapper to position the gradient border
- Add `sticky top-0 z-10` for sticky behavior

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/layout/ViewHeader.tsx
git commit -m "style: ViewHeader glass bg, gradient border, typography tokens, sticky"
```

---

## Phase 4: WorkspaceView + ToolResultCard

### Task 10: Overhaul WorkspaceView — Welcome State and Layout

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/WorkspaceView.tsx` (lines 278-420 approx)

- [ ] **Step 1: Read WorkspaceView.tsx fully**

Read `ghost-ai/ghost-desktop/src/components/views/WorkspaceView.tsx` — the entire file (1005 lines). Read it in chunks if needed.

- [ ] **Step 2: Refine task rail**

In the task rail section (left column):
- Width: change `w-[220px] min-w-[220px]` → `w-[200px] min-w-[200px]`
- Task items: Tighten spacing, use `text-[length:var(--font-size-xs)]` for text
- Status dots: Keep `w-[6px] h-[6px]`
- Empty state: Use more generous padding, centered ghost mark at lower opacity

- [ ] **Step 3: Refine welcome state**

In the welcome state (no messages):
- Ghost mark: `w-10 h-10 opacity-[0.15]` (slightly less visible than 0.2)
- Greeting: `text-[length:var(--font-size-2xl)] font-semibold tracking-[-0.03em]`
- Subtitle: `text-[length:var(--font-size-base)] text-ghost-muted`
- Capability chips: Ensure glass-surface, pill-like rounded-xl, subtle hover
- Example prompts grid: `gap-3` (slightly more space), glass-surface cards with ghost-lift on hover
- Center content with `max-w-[560px]` (already present)
- Add `max-w-[720px] mx-auto` wrapper around the message area for readability on wide screens

- [ ] **Step 4: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/WorkspaceView.tsx
git commit -m "style: WorkspaceView task rail width, welcome state typography, content max-width"
```

### Task 11: Overhaul WorkspaceView — Messages, Thinking, Composer

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/WorkspaceView.tsx` (lines 420-740 approx — MessageBubble, thinking indicator, composer area)

- [ ] **Step 1: Refine MessageBubble**

- User messages: Keep right-aligned, `bg-ghost-accent/10`, `rounded-2xl rounded-br-lg`, `max-w-[75%]`, `px-5 py-3.5`
- Assistant messages: Keep left-aligned, `glass-surface`, `rounded-2xl rounded-bl-lg`, `max-w-[80%]`
- Ghost mark: Keep `w-5 h-5 opacity-25`
- Error messages: Ensure danger background + icon are clear
- Provider error: More prominent danger styling with "Switch model" CTA

- [ ] **Step 2: Refine thinking indicator**

- Keep the three-dot animation (it's good)
- "Ghost is thinking..." text: `text-[length:var(--font-size-xs)] text-ghost-muted`
- Ensure the dots use the updated accent color

- [ ] **Step 3: Refine composer**

- Container: `rounded-2xl border ghost-transition` — on focus-within: `border-ghost-accent shadow-[0_0_0_3px_rgba(122,184,255,0.08)]`
- Send button: When has input: `bg-ghost-accent text-white shadow-[0_1px_10px_rgba(122,184,255,0.2)]`
- Toolbar: Use `text-[length:var(--font-size-xs)]` consistently
- Model picker dropdown: `glass-strong shadow-[var(--shadow-ghost-lg)] ghost-scale-in`
- Attachment previews: `ghost-scale-in` animation per attachment

- [ ] **Step 4: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/WorkspaceView.tsx
git commit -m "style: WorkspaceView messages, thinking indicator, composer refinements"
```

### Task 12: Overhaul WorkspaceView — ToolCall, Plan, Approval, Clarify Cards

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/WorkspaceView.tsx` (lines 800-1005 — sub-components)

- [ ] **Step 1: Refine ToolCallCard**

- Keep Card variant="accent"
- Badge: Use the updated pill badge
- Draft form inputs: Consistent glass bg, border, focus states matching Input component
- Approve/Deny buttons: Approve = primary, Deny = ghost

- [ ] **Step 2: Refine PlanCard**

- Each step container: `bg-ghost-glass rounded-[var(--radius-ghost-md)] p-4 border border-ghost-border-subtle`
- Step number: `font-mono text-ghost-muted`
- Risk badges: Use updated Badge component
- Step results: Clear status dot (6px) + status text
- Run plan button: primary. Cancel: ghost

- [ ] **Step 3: Refine ApprovalCard**

- Card variant="warning" — this is the most important card, it asks for authorization
- "Approval needed" badge: warning with dot
- Summary: `text-[length:var(--font-size-base)]`
- Approve: primary button. Deny: **danger** button (not ghost — consequential action)
- Expiry: `text-[length:var(--font-size-xs)] text-ghost-muted`

- [ ] **Step 4: Refine ClarifyCard and ClarifyFieldsForm**

- Field labels: `text-[length:var(--font-size-xs)] text-ghost-secondary font-medium`
- Inputs/textareas: Match the Input component styling (glass bg, accent focus)
- Submit/Cancel buttons: Submit = primary (disabled when fields empty), Cancel = ghost

- [ ] **Step 5: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/WorkspaceView.tsx
git commit -m "style: WorkspaceView tool/plan/approval/clarify cards refined"
```

### Task 13: Overhaul ToolResultCard

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/ToolResultCard.tsx`

- [ ] **Step 1: Read ToolResultCard.tsx**

Read `ghost-ai/ghost-desktop/src/components/ToolResultCard.tsx`.

- [ ] **Step 2: Refine styling**

Key changes:
- Status dot: `w-2 h-2` (8px, already correct)
- Tool label: `text-[length:var(--font-size-xs)] font-semibold uppercase tracking-wider`
- Summary text: `text-[length:var(--font-size-base)] text-ghost-text`
- Details button: `text-[length:var(--font-size-xs)]` ghost style
- Expanded JSON: `bg-ghost-bg rounded-[var(--radius-ghost-md)] p-3 text-[length:var(--font-size-xs)] font-mono border border-ghost-border-subtle`
- Container: `rounded-[var(--radius-ghost-md)]`

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/ToolResultCard.tsx
git commit -m "style: ToolResultCard typography tokens, refined container radius"
```

---

## Phase 5: Auth Flow Views

### Task 14: Overhaul LaunchScreen

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/LaunchScreen.tsx`

- [ ] **Step 1: Read LaunchScreen.tsx**

Read `ghost-ai/ghost-desktop/src/components/views/LaunchScreen.tsx`.

- [ ] **Step 2: Refine animation timing**

- Ghost mark entrance: Increase spring bounce slightly (`cubic-bezier(0.34, 1.56, 0.64, 1)` → keep, it's good)
- Ambient glow: Increase accent opacity by ~20% (e.g., `rgba(122, 184, 255, 0.075)` in the radial-gradient)
- Ensure updated accent color `#7ab8ff` is used if hardcoded anywhere
- Keep total duration at 2-2.5 seconds

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/LaunchScreen.tsx
git commit -m "style: LaunchScreen refined glow and accent colors"
```

### Task 15: Overhaul AuthScreen

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/AuthScreen.tsx`

- [ ] **Step 1: Read AuthScreen.tsx**

Read `ghost-ai/ghost-desktop/src/components/views/AuthScreen.tsx`.

- [ ] **Step 2: Refine auth card styling**

- Card: glass-strong, generous padding (`p-8` to `p-10`), `rounded-[var(--radius-ghost-xl)]`
- Inputs: Full width, consistent with Input component (glass bg, accent focus, rounded-md)
- Auth button: Full width primary with glow shadow
- Mode toggle: Ghost button style
- Error: `bg-ghost-danger-bg text-ghost-danger rounded-[var(--radius-ghost-md)] px-4 py-2.5`
- Brand: Ghost mark + wordmark with elegant spacing above the card
- Background ambient: centered radial gradient with `rgba(122, 184, 255, 0.05)` accent

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/AuthScreen.tsx
git commit -m "style: AuthScreen premium card, glass bg, refined inputs and glow"
```

### Task 16: Overhaul OnboardingScreen

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/OnboardingScreen.tsx`

- [ ] **Step 1: Read OnboardingScreen.tsx**

Read `ghost-ai/ghost-desktop/src/components/views/OnboardingScreen.tsx`.

- [ ] **Step 2: Refine onboarding styling**

- Progress bar: `h-[3px]` accent-colored, smooth transition
- Use case grid: glass-surface cards, larger emoji (24px), hover lift
- Name input: `text-[length:var(--font-size-xl)]`, centered
- Theme preview: Side-by-side cards showing color samples
- Continue: primary button. Skip: ghost button, right-aligned
- Each step: `ghost-onboarding-step` animation (translateX entrance)
- Updated accent color in any hardcoded references

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/OnboardingScreen.tsx
git commit -m "style: OnboardingScreen refined cards, progress bar, typography"
```

---

## Phase 6: Secondary Views

### Task 17: Overhaul SettingsView

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/SettingsView.tsx`

- [ ] **Step 1: Read SettingsView.tsx**

Read `ghost-ai/ghost-desktop/src/components/views/SettingsView.tsx`.

- [ ] **Step 2: Refine tab sidebar and content**

- Tab sidebar: glass-surface background on the container
- Active tab: `bg-ghost-accent-subtle text-ghost-text` with a `w-[3px]` accent left bar
- Hover: `hover:bg-ghost-glass-hover`
- Section dividers: `text-[length:var(--font-size-xs)] uppercase tracking-[0.08em] text-ghost-muted`
- Content area: `px-8 py-6 space-y-5 ghost-fade-in`
- Setting rows: Clean label + description + control layout
- Provider/model selection cards: Interactive with accent border when selected
- `ghost-fade-in` on tab content switch

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/SettingsView.tsx
git commit -m "style: SettingsView tab sidebar, accent active state, content refinements"
```

### Task 18: Overhaul PersonalizationView

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/PersonalizationView.tsx`

- [ ] **Step 1: Read PersonalizationView.tsx**

Read `ghost-ai/ghost-desktop/src/components/views/PersonalizationView.tsx`.

- [ ] **Step 2: Refine section cards and controls**

- Section cards: Use Card component with glass-surface
- Setting rows: label (font-size-base, primary text) + description (font-size-xs, muted) left, control right
- Select controls: glass bg, accent border on focus
- Toggle switches: accent color on, muted off, smooth 200ms transition
- Learning badges: "Active" = success variant, "Coming soon" = muted

- [ ] **Step 3: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/PersonalizationView.tsx
git commit -m "style: PersonalizationView section cards, controls, toggle refinements"
```

### Task 19: Overhaul TasksView, ActivityView, AccountsView, AccountView

**Files:**
- Modify: `ghost-ai/ghost-desktop/src/components/views/TasksView.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/views/ActivityView.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/views/AccountsView.tsx`
- Modify: `ghost-ai/ghost-desktop/src/components/views/AccountView.tsx`

- [ ] **Step 1: Read all four files**

Read each file.

- [ ] **Step 2: Refine TasksView**

- Stats grid: glass-surface cards with status dots + counts
- Task items: Compact, status dots, ghost-stagger animation
- Empty state: Centered, ghost mark, ghost-fade-in

- [ ] **Step 3: Refine ActivityView**

- Timeline line: `w-px bg-ghost-border-subtle`
- Colored dots: `w-2 h-2` with status colors
- Badges for activity type
- Header stats: Compact badges
- ghost-stagger on items

- [ ] **Step 4: Refine AccountsView**

- Google card: glass-surface with connection status
- Action buttons: Connect = primary, Disconnect = danger, Refresh = secondary
- Future integrations: dashed border card

- [ ] **Step 5: Refine AccountView**

- Profile card: avatar circle with accent-subtle bg + first letter
- Session/plan cards: glass-surface
- Logout button: danger variant

- [ ] **Step 6: Commit**

```bash
git add ghost-ai/ghost-desktop/src/components/views/TasksView.tsx ghost-ai/ghost-desktop/src/components/views/ActivityView.tsx ghost-ai/ghost-desktop/src/components/views/AccountsView.tsx ghost-ai/ghost-desktop/src/components/views/AccountView.tsx
git commit -m "style: TasksView, ActivityView, AccountsView, AccountView visual refinements"
```

---

## Phase 7: Verification

### Task 20: Full build verification and visual audit

- [ ] **Step 1: Run production build**

Run: `cd ghost-ai/ghost-desktop && npx vite build 2>&1 | tail -10`

Expected: Clean build, no errors.

- [ ] **Step 2: Check for hardcoded colors**

Search for any remaining hardcoded color values that should use tokens:
- Search for `#` hex codes in .tsx files (excluding SVG icon stroke/fill="none"/"currentColor")
- Search for raw `rgba(` in .tsx files (excluding SVG-specific attributes)

Fix any findings by replacing with appropriate design tokens.

- [ ] **Step 3: Verify accessibility classes still work**

Check that these CSS class selectors still exist and are complete in index.css:
- `.ghost-reduced-motion`
- `.ghost-high-contrast`
- `.ghost-font-large` / `.ghost-font-xlarge`
- `.ghost-larger-targets`
- `.ghost-theme-light` (complete light theme overrides)
- `.ghost-effects-standard` (glass fallback for low GPU)

- [ ] **Step 4: Final commit**

```bash
git add -A
git commit -m "style: fix remaining hardcoded values and verify accessibility"
```
