Vance v3 — Theme asset pack.

Per-theme icon + pattern stubs go here:
  /themes/vance/   — warm off-white default
  /themes/night/   — true dark
  /themes/library/ — cream + brown
  /themes/garden/  — sage
  /themes/studio/  — coral

Each theme directory may include:
  icon.svg       — 24x24 themed glyph for the active-theme pill
  pattern.svg    — optional repeating motif for the theme picker chip
  preview.png    — 600x360 thumbnail used in Settings → Personalization

Until assets are populated, the ThemeProvider falls back to the
data-theme attribute on <html> driving the CSS-token system in
src/lib/themes/presets.ts.
