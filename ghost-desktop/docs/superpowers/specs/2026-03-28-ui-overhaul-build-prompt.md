# Ghost AI Desktop — Complete UI Overhaul Build Prompt

You are performing a complete visual and UX overhaul of the Ghost AI desktop application. Ghost is a premium AI operator that controls browsers, desktop apps, executes multi-step plans, manages emails and calendars, and asks for user approvals. It is NOT a chatbot — it is an operator product.

The current UI has a "Liquid Glass" design system that is structurally sound but feels inconsistent, not premium enough, and needs a full visual pass to feel like a world-class desktop AI product.

---

## PROJECT STRUCTURE

The Ghost desktop app lives at `ghost-ai/ghost-desktop/src/`. Read every file listed below before making any changes. Understand the full architecture first.

```
src/
├── index.css                          — Design system tokens, glass utilities, animations, themes, accessibility
├── App.tsx                            — App shell, phase management (launch → auth → onboarding → app), root class list
├── main.tsx                           — Entry point
├── components/
│   ├── ToolResultCard.tsx             — Tool execution result display (success/failure, expandable details)
│   ├── layout/
│   │   ├── AppShell.tsx               — Main flex container (sidebar + content), responsive collapse at 1000px
│   │   ├── Sidebar.tsx                — Navigation sidebar (252px expanded, 60px collapsed), brand, status, nav, profile
│   │   └── ViewHeader.tsx             — Reusable view header bar with title, subtitle, actions
│   ├── ui/
│   │   ├── Badge.tsx                  — Status badges (6 variants, 2 sizes, optional dot)
│   │   ├── Button.tsx                 — Buttons (5 variants: primary/secondary/ghost/danger/icon, 3 sizes)
│   │   ├── Card.tsx                   — Container cards (5 variants, 3 padding sizes, optional interactive)
│   │   ├── EmptyState.tsx             — Empty state placeholder
│   │   ├── ErrorBoundary.tsx          — Error boundary with recovery UI
│   │   ├── GlassPanel.tsx             — Glass effect wrapper
│   │   ├── Input.tsx                  — Text input + textarea (2 variants)
│   │   ├── Skeleton.tsx               — Loading skeletons (Skeleton, SkeletonText, SkeletonCard)
│   │   ├── Toast.tsx                  — Toast notification system (context + hook, 4 variants, auto-dismiss)
│   │   └── Tooltip.tsx                — Hover tooltips (4 positions)
│   └── views/
│       ├── LaunchScreen.tsx           — App launch animation (3-phase: mark → wordmark → exit)
│       ├── AuthScreen.tsx             — Sign in / sign up (email + password, mode toggle)
│       ├── OnboardingScreen.tsx       — 4-step wizard (use case → name → password manager → theme)
│       ├── WorkspaceView.tsx          — MAIN VIEW: chat, messages, tool calls, plans, approvals, clarifications, composer, model picker, task rail, welcome state (51KB — largest file)
│       ├── TasksView.tsx              — Task tracking with stats grid
│       ├── ActivityView.tsx           — Activity timeline with colored dots
│       ├── AccountsView.tsx           — Google integration management
│       ├── AccountView.tsx            — User account / profile
│       ├── PersonalizationView.tsx    — User preferences (tone, verbosity, defaults)
│       └── SettingsView.tsx           — 9-tab settings (general, models, execution, autonomy, security, appearance, accessibility, language, experimental)
├── hooks/
│   ├── useAuth.ts
│   ├── useChat.ts
│   ├── useExecutionStream.ts
│   ├── useGoogle.ts
│   └── useSettings.ts
├── assets/                            — Ghost branding SVGs (ghost-mark-white.svg, ghost-wordmark-white.svg, variants)
└── types/index.ts
```

---

## DESIGN DIRECTION

The redesigned UI must feel like a premium macOS-native AI operator. Think Apple + Vercel — soft, premium, calm, powerful.

### The feeling you are creating:

- **Cozy and elegant** — warm enough to use for hours, not cold or sterile
- **Liquid glass** — frosted translucent panels with layered depth, but with restraint (no unreadable text, no overwhelming blur)
- **Apple-inspired** — polished macOS feel, subtle glassmorphism, beautiful spacing, clean hierarchy
- **Calm and powerful** — the interface communicates capability through clarity, not visual noise
- **Premium and modern** — every pixel feels considered, nothing looks default or template-y
- **Accessible** — excellent contrast, keyboard navigation, reduced motion support

### What it must NOT feel like:

- Generic SaaS dashboard
- AI startup template
- Toy or gimmick
- Overly dark and harsh
- Neon sci-fi
- Cluttered
- Corporate enterprise software
- Childish or over-animated

---

## DESIGN SYSTEM OVERHAUL — index.css

The design token system in `index.css` is the foundation. Overhaul it to create richer visual depth.

### Color Palette — Dark Theme

Refine the core palette for a warmer, deeper, more premium feel:

- **Background**: Slightly warmer charcoal, not pure cold gray. Think `#0c0c10` to `#0e0e14` range — deep but not dead black
- **Surfaces**: Increase the warmth in glass layers. Current `rgba(255,255,255,0.028)` feels too neutral. Add the faintest warm tint
- **Glass**: Refine glass surface opacity for better layered depth. Three clear tiers: subtle, medium, strong. Each should be visually distinguishable when overlaid
- **Text**: Primary should be warm white (`#ededf0`), not cold. Secondary at ~55% opacity. Muted at ~35%
- **Accent**: The current `#6cb4ff` is fine but consider slightly warmer — `#7ab8ff` or similar soft sky blue. The accent should feel inviting, not clinical
- **Borders**: Subtle enough to create separation without harshness. Current values are good but ensure border-hover and border-focus feel responsive
- **Status colors**: Keep green/amber/red/blue but ensure their background variants are visible enough against the dark background to be useful

### Color Palette — Light Theme

The light theme should feel like frosted glass on a bright day:

- **Background**: Soft warm white, not stark. `#f7f8fa` to `#f9fafb` range
- **Glass**: True frosted white glass with good blur. `rgba(255,255,255,0.7)` to `rgba(255,255,255,0.9)` range
- **Text**: Deep warm charcoal, not pure black
- **Accent**: Slightly deeper blue for readability on light backgrounds

### Typography Scale

Add a proper type scale as CSS custom properties:

```
--font-size-xs:    11px
--font-size-sm:    12px
--font-size-base:  13px
--font-size-md:    14px
--font-size-lg:    16px
--font-size-xl:    18px
--font-size-2xl:   22px
--font-size-3xl:   28px
```

Add font-weight tokens:
```
--font-weight-normal:   400
--font-weight-medium:   500
--font-weight-semibold: 600
```

Add line-height tokens:
```
--leading-tight:    1.3
--leading-normal:   1.5
--leading-relaxed:  1.6
```

### Spacing Scale

Add a spacing rhythm. All spacing throughout the app should use these:

```
--space-1:   4px
--space-2:   8px
--space-3:   12px
--space-4:   16px
--space-5:   20px
--space-6:   24px
--space-8:   32px
--space-10:  40px
--space-12:  48px
```

### Shadows

Refine the shadow system for better depth perception:

- **sm**: Barely visible, for inline elements and subtle separation
- **md**: Cards and panels — visible but gentle
- **lg**: Modals, dropdowns, floating panels — prominent
- **glow**: Accent glow for focus states and active elements — should feel alive, not harsh

All shadows should use layered composite values (2-3 shadow declarations combined) for realism.

### Border Radius

The current radius tokens are good. Ensure consistent usage:

- **sm (8px)**: Small elements — badges, pills, inputs
- **md (12px)**: Buttons, cards, panels
- **lg (16px)**: Larger containers, modals
- **xl (20px)**: Hero elements, welcome cards

### Animations

Refine existing animations and add missing ones:

- **ghost-fade-in**: Keep, but increase translateY from 4px to 6px for more presence
- **ghost-slide-up**: Keep, good for cards appearing
- **ghost-scale-in**: Keep, good for badges/tooltips
- **ghost-pulse**: Make smoother, reduce opacity change range (0.6 to 1.0 instead of 0.5 to 1.0)
- **ghost-shimmer**: Keep for loading states
- **ghost-stagger**: Extend to support 12+ children (currently only 8)
- **ghost-lift**: Refine hover lift to -2px with better shadow transition
- **ghost-glow**: Make more subtle
- **ghost-thinking-dot**: Keep, good animation
- **ghost-msg-appear**: Keep
- **NEW — ghost-expand**: For expandable sections (height auto-transition)
- **NEW — ghost-button-press**: Subtle scale(0.96) with fast spring-back for tactile button feedback
- All animation durations should use cubic-bezier easing, never linear
- All animations must respect `prefers-reduced-motion` and the `ghost-reduced-motion` class

### Glass Utility Classes

Refine the three glass tiers:

- `.glass` — Default: barely-there translucency. Backdrop blur 20-24px. For backgrounds and subtle layering
- `.glass-strong` — Prominent: clearly frosted. Backdrop blur 28-32px. For elevated panels, dropdowns, modals
- `.glass-surface` — Surface: gradient-based translucency with subtle top-left to bottom-right lighting. For cards, containers
- `.glass-highlight` — Keep the top-edge highlight, but make it respond to hover (brighter on hover)

---

## COMPONENT OVERHAUL

### 1. AppShell (layout/AppShell.tsx)

- Add a subtle 1px inner shadow on the main content area to create depth separation from the sidebar
- The ambient gradient background should be more alive — add a very subtle, slow-moving radial gradient (animation over 20+ seconds, barely perceptible)
- Ensure the sidebar border feels like a glass edge, not a hard line

### 2. Sidebar (layout/Sidebar.tsx)

- **Brand section**: Ghost logo + name should have more breathing room. Add a subtle glow behind the ghost mark on hover
- **Status bar**: Redesign as a more compact, elegant status pill. The connected/offline indicator and autonomy mode should feel like a single cohesive status element, not two separate text runs
- **Model indicator**: Style as a subtle chip, not a separate bar. Consider merging into the status section
- **Navigation items**:
  - Active state: Use a softer accent background (accent at 8-10% opacity), not glass-strong. The left accent bar is good — make it slightly wider (3px → 4px) and add a subtle glow
  - Hover state: More subtle glass-hover effect. Add a 150ms transition
  - Icons: Ensure 18px consistent, add subtle opacity transition on hover (0.6 → 1.0)
  - Section dividers: The "Configuration" label needs more top spacing (pt-5 is good, keep it)
- **Collapsed state**: The 60px width is correct. Ensure tooltips appear with a smooth ghost-scale-in animation
- **Profile section**: The avatar circle should have a subtle ring on hover. Add a glass-hover background for the whole button area
- **Overall**: The sidebar should feel like a frosted glass panel floating beside the content. Add a very subtle inner glow at the top

### 3. ViewHeader (layout/ViewHeader.tsx)

- Add a frosted glass background with blur (currently semi-transparent bg). It should feel sticky and elevated
- Title should use the font-size-lg token
- Subtitle should use font-size-sm with secondary text color
- Add a subtle bottom border that fades at the edges (use a gradient border)
- Actions area should be vertically centered
- Consider adding a subtle backdrop-blur so content scrolls smoothly behind it

### 4. Button (ui/Button.tsx)

This is critical — buttons set the tactile feel of the entire app.

- **Primary**:
  - Background: accent color at 85-90% opacity, not 100%
  - Hover: Slight brightness increase + gentle upward shadow expansion
  - Active: Scale to 0.97 + shadow reduction (already has this, refine the timing)
  - Add a subtle glow shadow (`0 0 20px accent/12%`) that appears on hover
  - Border-radius: Use radius-md (12px)
- **Secondary**:
  - Glass-strong background with clear border
  - Hover: Border brightens, background slightly more opaque
  - Feel: Solid but not heavy
- **Ghost**:
  - Completely transparent at rest
  - Hover: Subtle glass-hover background fades in
  - Good for inline actions, icon buttons
- **Danger**:
  - Red-tinted background at low opacity
  - Border: subtle red
  - Hover: Intensify the red tint slightly
- **Icon**:
  - Circular feel (equal padding, rounded-lg)
  - Hover: Glass-hover background with smooth icon color transition
- **All variants**:
  - Add `ghost-button-press` animation on active state (fast, spring-back scale)
  - Focus-visible must show accent ring (2px solid, 2px offset)
  - Disabled: 35% opacity, no pointer events
  - Transitions: 200ms cubic-bezier for all properties

### 5. Card (ui/Card.tsx)

- **Default**: Glass-surface with glass-highlight. Clean border. Shadow-sm
- **Raised**: Glass-strong with shadow-md. For elevated content
- **Accent/Warning/Danger**: Status-colored background at very low opacity. Border matches status color at 15-20% opacity
- **Interactive**: On hover, card lifts 2px with shadow-md transition. Border brightens
- **All variants**:
  - Border radius: radius-lg (16px) — more premium roundness
  - Padding should use the spacing scale tokens
  - Add a ghost-slide-up animation when cards first appear (staggered if in a list)

### 6. Input (ui/Input.tsx)

- Background: glass background (transparent frosted feel)
- Border: ghost-border-subtle at rest, ghost-border on hover, accent on focus
- Focus state: Accent border + subtle accent glow ring (3px, accent at 10% opacity)
- Placeholder text: muted color, slightly italic feel
- Border-radius: radius-md (12px)
- Padding: Comfortable — px-4 py-3 for standard, px-3 py-2 for compact
- The textarea variant should auto-resize smoothly
- Add a subtle transition on border-color (200ms)

### 7. Badge (ui/Badge.tsx)

- Tighter padding (px-2.5 py-0.5 for sm, px-3 py-1 for md)
- Border-radius: full (rounded-full) for a pill shape
- The dot indicator should pulse gently for "active" states (success, info)
- Font-size: Use font-size-xs (11px)
- Add a subtle border matching the variant color at low opacity for better definition

### 8. Toast (ui/Toast.tsx)

- Position: Top-center, not top-right (more Apple-like)
- Glass-strong background with strong blur
- Slide down from top with ghost-slide-up (inverted — translateY from -12px to 0)
- Status bar on the left edge (4px wide, full height, variant color)
- Close button: ghost icon style
- Auto-dismiss progress indicator: a thin line at the bottom that shrinks over the duration

### 9. Tooltip (ui/Tooltip.tsx)

- Background: ghost-bg-secondary (solid dark), not glass (tooltips should be opaque for readability)
- Tight padding (px-3 py-1.5)
- Small border-radius (radius-sm, 8px)
- Shadow-md for depth
- ghost-scale-in animation (already used, keep it)
- Max-width: 200px
- Font-size: font-size-xs

### 10. Skeleton (ui/Skeleton.tsx)

- Shimmer animation should be smoother and slower (3s instead of 2s)
- Base color: slightly lighter than current (more visible against dark bg)
- Border-radius should match the element it's replacing

### 11. EmptyState (ui/EmptyState.tsx)

- Center vertically and horizontally in its container
- Ghost mark at low opacity (15-20%), larger (48px)
- Title: font-size-md, secondary color
- Description: font-size-sm, muted color
- Add breathing room — generous spacing between elements
- Optional: subtle ghost-fade-in animation on mount

---

## VIEW OVERHAUL

### 12. LaunchScreen (views/LaunchScreen.tsx)

- The launch animation is already good. Polish the timing:
  - Ghost mark: scale from 0.85 to 1.0 with spring easing (more bounce)
  - Wordmark: fade in 200ms after mark completes
  - Exit: smooth opacity + slight scale-down (0.98)
- The ambient glow should be slightly more visible (increase accent opacity by ~20%)
- Keep it elegant and fast — the whole sequence should take 2-2.5 seconds max

### 13. AuthScreen (views/AuthScreen.tsx)

- Center the auth card both vertically and horizontally
- Card should be glass-strong with generous padding (space-8 to space-10)
- Ghost brand section above the card: ghost mark + wordmark, elegant spacing
- Inputs: Full width, comfortable padding, clear focus states
- Auth button (Sign in / Sign up): Full width primary button with the glow effect
- Mode toggle ("Sign up" / "Sign in" link): Ghost button style, positioned below the main button
- Error display: Subtle danger background with danger text, not jarring
- The ambient background should have a centered radial gradient glow (accent color at very low opacity)
- Add a beautiful entrance animation for the card (scale from 0.96 + translateY from 20px)

### 14. OnboardingScreen (views/OnboardingScreen.tsx)

- Progress bar: Thin (3px), accent-colored, smooth width transition
- Each step card should animate in from the right (translateX: 20px → 0)
- Use case grid: 2-column, cards with glass-surface background, emoji larger (24px), hover lift effect
- Name input: Large, centered, font-size-xl
- Theme selection: Side-by-side preview cards showing actual color samples
- Continue/Skip buttons: Primary for continue, ghost for skip, right-aligned
- Overall feel: Welcoming, clear, not overwhelming

### 15. WorkspaceView (views/WorkspaceView.tsx) — MOST IMPORTANT

This is where users spend 90% of their time. It must be exceptional.

#### 15a. Layout Structure

The workspace has three columns:
1. **Left: Task rail** (220px) — activity feed
2. **Center: Execution canvas** — messages, tool results, plans, approvals
3. The composer bar at the bottom

Keep this structure but refine:

- **Task rail**:
  - Reduce width to 200px for more content space
  - Header: Clean label "Tasks" with count badge
  - Task items: Tighter, more compact. Status dot (6px), message text (font-size-xs), status label
  - Hover: subtle glass-hover background
  - Empty state: Centered, ghost mark at low opacity, helpful text
  - Footer: Compact stats (completed / failed counts)
  - Consider making the task rail collapsible (hide button in header)

- **Center: Execution canvas**:
  - Generous horizontal padding (space-8 on each side)
  - Messages should have comfortable vertical spacing (space-4 between messages)
  - Content should be max-width 720px and centered for readability on wide screens

#### 15b. Welcome State (no messages)

This is the first thing users see. Make it beautiful.

- Ghost mark: 40px, opacity 20%, centered
- Greeting: "Good morning/afternoon/evening" — font-size-2xl, semibold, tight letter-spacing
- Subtitle: Friendly, concise — font-size-base, muted color
- Capability chips: Horizontal row, glass-surface background, icon + label, subtle hover effect. These should feel like soft pills, not rigid boxes
- Example prompts: 2-column grid, glass-surface cards, category label (tiny, uppercase, muted) + prompt text. On hover: glass-hover bg + slight lift. On click: populate input
- Everything should stagger-animate in (ghost-stagger class on containers)
- Overall: Breathable, not cramped. Generous vertical spacing between sections

#### 15c. Message Bubbles

- **User messages**:
  - Right-aligned
  - Accent background at 10% opacity (current approach is good)
  - Border-radius: 20px with bottom-right at 8px (chat bubble feel)
  - Max-width: 75% of canvas
  - Font-size: font-size-base
  - Padding: px-5 py-3.5

- **Assistant messages**:
  - Left-aligned
  - Ghost mark (20px, 25% opacity) to the left of the bubble
  - Glass-surface background
  - Border-radius: 20px with bottom-left at 8px
  - Max-width: 80% of canvas
  - Whitespace: pre-wrap for content formatting
  - Font-size: font-size-base, relaxed line-height

- **Error messages**:
  - Danger background at low opacity with danger border
  - Error icon (warning triangle) inline
  - Helpful error text in secondary color below the raw error

- **Provider error messages**:
  - More prominent danger styling
  - Clear call-to-action ("Switch model" button inline)
  - Provider error explanation in secondary text

- **Message animation**: ghost-msg-appear on each new message (fade + slight slide up)

#### 15d. Thinking Indicator

- Left-aligned like assistant messages
- Glass-surface bubble
- Three dots with ghost-thinking-dot animation (staggered delays — 0ms, 150ms, 300ms)
- "Ghost is thinking..." label in muted text
- The whole indicator should pulse subtly

#### 15e. Tool Call Card (approval request for a single tool)

- Card variant: accent (soft blue tint)
- ghost-slide-up animation on appear
- Header: Tool name badge (info variant) + "requires approval" label in muted text
- For email drafts: Full form with to/subject/body inputs, comfortable spacing
- For other tools: Expandable parameter view (details/summary element), clean JSON formatting in monospace
- Approve button: Primary, prominent
- Deny button: Ghost variant, secondary
- Buttons should be at the bottom with comfortable spacing

#### 15f. Plan Card (multi-step execution plan)

- Card variant: accent
- Header: "Plan" label + step count badge
- Each step:
  - Glass background container with subtle border
  - Step number (monospace, muted) + step title + risk badge
  - Tool name in monospace below
  - High-risk steps: Checkbox to approve (accent checkbox styling)
  - Step results: Inline status indicator (success dot = green, skipped = amber, failed = red) with summary text
- Run plan / Cancel buttons at the bottom
- This card communicates "here's what I want to do" — it should feel trustworthy and clear

#### 15g. Approval Card (runtime approval for high-risk action)

- Card variant: warning (soft amber tint)
- Header: "Approval needed" badge (warning, with dot) + tool name badge (muted)
- Summary text: Clear, readable
- Expandable payload preview: JSON in monospace
- Expiry notice: Small muted text
- Approve: Primary button
- Deny: Danger button (not ghost — this is a consequential action)
- This card must feel IMPORTANT — it's asking the user to authorize something. The warning styling should convey gravity without being alarming

#### 15h. Clarify Card (Ghost needs more information)

- Card variant: accent
- "Confirm:" or "Details needed:" prefix in accent color
- For simple confirmations (no missing fields): Confirm / Cancel buttons
- For field input:
  - Clean form layout
  - Each field: Label (font-size-xs, secondary, semibold) + input
  - Textarea for body fields
  - Submit / Cancel buttons
  - Submit should be disabled until all fields are filled (visual disabled state)

#### 15i. Composer

The composer is the primary interaction point. It must feel exceptional.

- **Container**: Rounded-2xl, glass border. On focus-within: accent border + subtle accent glow ring
- **Attachment button**: Left side, icon button style, paperclip icon
- **Text area**: Flexible height (auto-resize to content, max 160px). Clean, no visible border. Placeholder: "Tell Ghost what to do..." in muted color
- **Send button**: Right side, rounded-xl. When input is empty: muted glass background. When input has text: accent background with glow shadow. Loading state: spinning accent ring
- **Toolbar below composer**:
  - Left: Model/provider selector (compact chip with dot + provider/model text + chevron). Opens a dropdown
  - Left: Autonomy mode indicator (dot + mode name)
  - Left: Attachment count when files are attached
  - Right: "Ghost is thinking..." pulse text when loading + version label
- **Model picker dropdown**:
  - glass-strong background with good blur
  - Provider tabs at top
  - Model list with radio-dot selection, name, description, tier label
  - Smooth ghost-scale-in animation
  - Shadow-lg for elevation
- **Attachment preview strip**:
  - Horizontal scroll, above the composer input
  - Each attachment: small thumbnail/icon + filename + size + remove button
  - Ghost-scale-in animation for each

- **Provider error state**: When in provider-error state, the composer border turns danger red with danger-bg background. A banner above the composer shows the error with a "Switch model" action button

#### 15j. Draft Ready Card

- Appears when an email draft is ready
- Accent card with "Draft ready" label + draft ID in monospace
- Send / Dismiss buttons

### 16. ToolResultCard (components/ToolResultCard.tsx)

- Rounded-xl container with status-colored background at low opacity
- Status dot (8px, not 6px) for clearer status communication
- Tool category label: uppercase, font-size-xs, tracking-wider, status color
- Summary text: font-size-base, primary text color
- Details toggle: Small ghost button "Details" / "Hide"
- Expanded JSON: Dark background (ghost-bg), rounded-lg, monospace, bordered
- Success: green tint. Failure: red tint. Clear visual distinction

### 17. TasksView (views/TasksView.tsx)

- Stats grid: 3 columns, each in a glass-surface card with icon + count + label
- Running count: accent dot, accent text
- Completed count: success dot, success text
- Failed count: danger dot, danger text
- Task list: Compact items with status dots, message text, badges
- Empty state: Centered, Ghost mark, helpful text
- Stagger animation for task items

### 18. ActivityView (views/ActivityView.tsx)

- Timeline visualization: Vertical line (1px, border-subtle) with colored dots at each node
- Each activity item: dot + timestamp area + description
- Color coding: green (success), red (fail), blue (info/reasoning), amber (retry/pending)
- Badge labels for activity type
- Header with stats: succeeded / failed / total counts in compact badges
- Empty state with Ghost mark
- Stagger animation on items

### 19. AccountsView (views/AccountsView.tsx)

- Google integration card: glass-surface card
- Connected state: Success dot + "Connected" label + email + scope + expiry
- Action buttons: Connect (primary), Disconnect (danger), Refresh (secondary)
- Future integrations: Dashed border placeholder card with "Coming soon" text
- Clean, spacious layout

### 20. AccountView (views/AccountView.tsx)

- Two states: Logged out (auth form) and logged in (profile)
- Profile: Avatar circle (accent-subtle background, first letter) + email + user ID
- Session info card
- Plan/tier card with badge
- Logout button: danger variant
- Clean card-based layout

### 21. PersonalizationView (views/PersonalizationView.tsx)

- Section cards: Identity, Communication, Defaults, Learning
- Each setting row: Label (font-size-base, primary text) + description (font-size-xs, muted) on the left, control on the right
- Select controls: Glass background, accent border on focus, clean dropdown feel
- Toggle switches: Smooth animated toggle, accent color when on, muted when off, 200ms transition
- Learning section: Status badges (Active = success, Coming soon = muted)
- Comfortable spacing between settings

### 22. SettingsView (views/SettingsView.tsx)

- Tab sidebar (200px): Glass-surface background
  - Active tab: glass-strong background with accent left bar
  - Hover: glass-hover
  - Section dividers: Uppercase, font-size-xs, muted, generous top padding
- Content area: Scrollable, padded (space-8 horizontal, space-6 vertical)
- Each settings section in a Card
- Setting rows: Clean label + description + control layout
- Provider selection (Models tab): Interactive cards with accent border when selected
- Model selection: List items with radio-dot, name, description, tier
- All controls: Consistent styling with the Input and Select components
- Ghost-fade-in animation when switching tabs

---

## ACCESSIBILITY REQUIREMENTS

These are non-negotiable. Every change must maintain or improve accessibility.

1. **Keyboard navigation**: Every interactive element must be reachable via Tab. Focus order must be logical
2. **Focus states**: `focus-visible` must show a clear accent ring (2px solid, 2px offset) on ALL interactive elements — buttons, inputs, links, cards
3. **Color contrast**: All text must meet WCAG AA contrast ratios. Primary text on dark bg: minimum 7:1. Secondary text: minimum 4.5:1. Muted text: minimum 3:1
4. **Reduced motion**: The `ghost-reduced-motion` class and `prefers-reduced-motion` media query must disable ALL animations and transitions. Currently implemented — do not break this
5. **High contrast mode**: The `ghost-high-contrast` class must increase text brightness, border visibility, and glass opacity. Currently implemented — do not break this
6. **Font scaling**: `ghost-font-large` (110%) and `ghost-font-xlarge` (120%) classes must work. Currently implemented — do not break this
7. **Larger targets**: `ghost-larger-targets` class must enforce 44px minimum height on buttons/inputs. Currently implemented — do not break this
8. **ARIA**: Proper aria-labels on icon-only buttons, aria-current on active nav items, aria-live on toast notifications, aria-hidden on decorative elements
9. **Screen reader**: Status changes, loading states, and error states must be announced via aria-live regions
10. **Color alone**: Never use color as the only indicator. Status dots must be paired with text labels. Error states must have icons AND color

---

## ANIMATION AND TRANSITION GUIDELINES

1. **Duration**: 150-300ms for micro-interactions (hover, focus). 200-400ms for entrance animations. 300-600ms for page transitions
2. **Easing**: Always use cubic-bezier curves. For entrances: `cubic-bezier(0.4, 0, 0.2, 1)`. For bouncy elements: `cubic-bezier(0.34, 1.56, 0.64, 1)`. Never use `linear` or `ease`
3. **Stagger**: When multiple elements appear, stagger by 40-50ms each. Max 8-12 staggered elements
4. **Direction**: New content enters from below (translateY). Removed content exits upward. Modal-like elements scale in from 0.96
5. **Hover**: Subtle and immediate. 150ms transitions. Small transform changes (translateY -1px to -2px). Shadow expansion
6. **Active/Press**: Quick scale down (0.97) with fast spring-back. Shadow reduction
7. **Loading**: Use ghost-shimmer for skeleton states. Use ghost-thinking-dot for indicator dots. Use spinner for button loading states
8. **Respect motion preferences**: Every animation must be disabled when reduced motion is requested

---

## RESPONSIVENESS

1. **Sidebar collapse**: At viewport width < 1000px, sidebar auto-collapses to 60px icon mode
2. **Task rail**: Consider auto-hiding at viewport width < 800px
3. **Content max-width**: Message content should max out at 720px and center on wide screens
4. **Composer**: Should span full width minus padding, never wider than the content area
5. **Cards and grids**: Use flexible layouts that adapt to available space
6. **Font sizing**: Respect the font-scale accessibility classes

---

## EXECUTION INSTRUCTIONS

1. **Read all files first.** Understand the full codebase before making changes. Read every .tsx and .css file listed in the project structure
2. **Start with index.css.** The design system tokens are the foundation. Get those right first
3. **Then overhaul UI components** (ui/ directory) — Button, Card, Input, Badge, Toast, Tooltip, Skeleton, EmptyState, GlassPanel
4. **Then layout components** — AppShell, Sidebar, ViewHeader
5. **Then view components** — Start with WorkspaceView (the most important), then AuthScreen, OnboardingScreen, LaunchScreen, then the remaining views
6. **Keep the app functional.** Do not change any component props, hook interfaces, or state management. This is a VISUAL overhaul only — the same props come in, the same callbacks fire. Only change JSX structure and styling
7. **Use Tailwind CSS classes** for all styling, referencing the CSS custom properties you define in index.css. Do not introduce CSS modules, styled-components, or inline styles
8. **Use the design tokens.** Replace all hardcoded color values, font sizes, spacing, shadows, and border-radius with the token system from index.css
9. **Maintain the glass utility classes** (.glass, .glass-strong, .glass-surface, .glass-highlight) and the animation classes. Enhance them, don't remove them
10. **Do not split WorkspaceView** into sub-components. Keep the same file structure. The file is large but the internal components (MessageBubble, ToolCallCard, PlanCard, ApprovalCard, ClarifyCard, ClarifyFieldsForm) are already well-organized. Improve them in place
11. **Test that the light theme still works** after all changes. The `.ghost-theme-light` class overrides must remain complete
12. **Test that accessibility features still work** — reduced motion, high contrast, font scaling, larger targets
13. **Be thorough.** This is a full-app pass. Every view, every component, every state. Do not leave any component untouched
14. **When in doubt, choose restraint.** A subtle, barely-noticeable improvement is better than an over-designed one. The goal is premium elegance, not visual spectacle
