import type { ReactElement, CSSProperties } from "react";
import { getThemeById, CSS_VAR_MAP, type ThemeId, type ThemeTokens } from "../../lib/themes/presets";

function tokenVars(id: ThemeId): CSSProperties {
  const t = getThemeById(id).tokens;
  const style: Record<string, string> = {};
  (Object.keys(CSS_VAR_MAP) as (keyof ThemeTokens)[]).forEach((k) => {
    const v = t[k];
    if (v != null) style[CSS_VAR_MAP[k]] = String(v);
  });
  return style as CSSProperties;
}

export function ThemeMiniPreview({ id }: { id: ThemeId }): ReactElement {
  return (
    <div style={{ ...tokenVars(id), background: "var(--bg)", borderRadius: "var(--r-card)", overflow: "hidden" }}>
      <div style={{ display: "flex", height: 96 }}>
        <div style={{ width: 26, background: "var(--bg-2)" }} />
        <div style={{ flex: 1, padding: 10 }}>
          <div style={{ background: "var(--surface)", boxShadow: "var(--shadow-1)", borderRadius: "var(--r-control)", height: 30, marginBottom: 8 }} />
          <span style={{ display: "inline-block", padding: "3px 8px", borderRadius: "var(--r-control)", background: "var(--accent)", color: "var(--bg)", fontSize: 9, fontWeight: 600, fontFamily: "var(--font-display)" }}>Aa</span>
        </div>
      </div>
    </div>
  );
}
