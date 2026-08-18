# Vance — Theme & View Audit (Artistic Theme System Sprint)

**Date:** 2026-06-03 · **Scope:** ghost-desktop only (app UI). Public website + Nikolai OS Dashboard untouched.

This audit backs the artistic-theme + app-surface rebuild. It pairs with
`2026-06-03-theme-system-research.md`, `2026-06-03-product-copy-audit.md`, and the
decision doc `2026-06-03-theme-system-design.md`.

---

## 1. Theme audit (8 themes)

Architecture before this sprint: `lib/themes/presets.ts` (color tokens + font per theme),
`ThemeProvider` (applies tokens to CSS vars + sets `data-theme`), and a per-theme
`*Personality` overlay (fixed, pointer-events:none, z-1) dispatched by `ThemePersonality`.
**Key fact:** the 7 non-Vance themes are dev-gated in Settings (`import.meta.env.DEV`)
under a "ships monochrome-only" doctrine — they are visible in development, gated in prod.

| Theme | Color-only? | Distinct identity | Background | Motion | Easter egg (before) | Readable | Verdict before |
|---|---|---|---|---|---|---|---|
| Vance | tokens | blank canvas | one breathing dot | almost none | none | yes | **thin** — too empty to feel intentional |
| Night | tokens | strong (stars) | hand-placed starfield | twinkle | none | yes | good base, no payoff/secret |
| Library | tokens | weak | none | none | none | yes | a palette, not a room |
| Garden | tokens | weak | none | none | none | yes | a palette, not a place |
| Studio | tokens | weak | none | none | none | yes | a palette |
| Flower | tokens | medium | none | none | none | yes | a palette |
| Cosmic | tokens | strong (nebula+stars) | nebula + stars | static | none | yes | good base, no payoff/secret |
| Warm | tokens | weak | none | none | none | yes | a palette |

**Findings:** (a) only Night/Cosmic had real atmosphere; the rest were color swaps —
exactly the "vibe-coded" complaint. (b) **No theme had an easter egg.** (c) Theme
descriptions were pure visual-mood ("For evening work"). (d) No metadata layer — themes
couldn't *describe themselves*, so the gallery couldn't either. (e) Glass tokens were
shared across all themes (no per-theme warmth).

## 2. View / tab audit

| View | Purpose clear? | Hierarchy | Empty/loading/error | Copy honest & on-brand | Notes |
|---|---|---|---|---|---|
| Home (Workspace) | yes | good (P14/15/16) | yes | **was weak** — "Vance is yours" idle subtitle said nothing | now leads with what Vance takes on |
| Simple Mode | yes | good | good (setup/blocked honest) | mostly good; personalize line flat | warmed personalize copy |
| Work (Tasks) | yes | good | good (receipts, NOT SENT) | honest (draft-first, payments blocked) | strongest "finished" view |
| Memory | yes | good | good (approve-every-memory) | warm, honest | fine |
| Trust | yes | good | good | strong ("handle the work, approve the risk") | fine |
| Settings | yes | dense | n/a | **About said "monochrome workspace"** (worst line in app) | rebuilt About; gallery enriched |
| Agents | yes | good | good | "Your team" — strong anchor | fine |
| Search / ⌘K | yes | good | good | placeholder said "chats/tasks" | aligned to conversations/work |
| Right rail | contextual | good (P15) | n/a | fine | fine |
| ThinkingStream | yes | good (P16) | n/a | labeled Vance "Assistant" | → "Lead" |

**Findings:** the views are structurally sound (P13–P16 did the heavy IA work). The real
weakness flagged as "chopped/incomplete" is **(1) the About/positioning copy mis-selling
the product, (2) the generic font-"V" in the theme gallery, and (3) themes that don't feel
designed** — not broken layouts. So this sprint targets brand mark + copy + theme craft +
glass material, and treats deep per-view IA surgery as already largely done (P14–P16),
with remaining polish flagged as P1.

## 3. Signature V-mark audit

The "weird generic V" was **font-dependent**:
- Theme gallery cards rendered `<span>V</span>` in a serif font (`microV`) → generic glyph.
- Every `public/brand/*.svg` icon used a Cormorant **text** "V" via a Google-Fonts
  `@import` → falls back to Georgia serif "V" when the webfont can't load (baked app
  icon, OG, offline). `index.html` pointed at a stale `theo-mark.svg`.
- Stale **Ghost/Theo** brand files littered `public/` (visible-Ghost-branding risk).

Fixed in commit `fix(vance-brand)`: geometric mark everywhere (`M6 6 L16 26 L26 6`),
brand SVGs rewritten font-independent, stale files retired, binary `icon.ico` regen
documented honestly (needs raster tooling not present in this environment).

## 4. Conclusions feeding the design

1. Build a **theme metadata layer** so a theme owns concept + atmosphere + motion +
   easter egg (done: `THEME_META`).
2. Give every theme a **real atmosphere + one easter egg**, accessibility-gated (done in
   the personality overlays).
3. **Per-theme glass tint** + stronger specular material (done in `index.css`).
4. Make the **gallery describe the environment**, not show a swatch (done: `ThemeWorldNote`).
5. Fix the **mark** and the **copy** first — they were the loudest "cheap" signals (done).
