import type { ReactElement } from "react";
import { THEMES, THEME_META, type ThemeId } from "../../lib/themes/presets";
import { ThemeMiniPreview } from "./ThemeMiniPreview";

const GROUPS: { label: string; ids: ThemeId[] }[] = [
  { label: "Light", ids: ["vance", "library", "studio", "flower", "warm", "garden"] },
  { label: "Dark",  ids: ["night", "cosmic", "ocean", "dark"] },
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
                <button
                  key={id}
                  onClick={() => onPick(id)}
                  aria-pressed={active}
                  title={meta.atmosphere}
                  className="v-press"
                  style={{
                    textAlign: "left",
                    padding: 0,
                    border: active ? "2px solid var(--accent)" : "0.5px solid var(--border)",
                    borderRadius: "calc(var(--r-card) + 2px)",
                    background: "transparent",
                    cursor: "pointer",
                    boxShadow: active ? "var(--shadow-pop)" : "var(--shadow-1)",
                  }}
                >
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
