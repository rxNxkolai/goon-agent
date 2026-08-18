/**
 * ModeToggle — the List / Theater segmented control that lives in the
 * AgentsView header. Token-styled, click-driven (no animated underline, so no
 * desync). Default state is "List".
 */

export type Surface = "list" | "theater";

const OPTIONS: { id: Surface; label: string }[] = [
  { id: "list", label: "List" },
  { id: "theater", label: "Theater" },
];

export function ModeToggle({ value, onChange }: { value: Surface; onChange: (v: Surface) => void }) {
  return (
    <div className="theater-modetoggle" role="tablist" aria-label="Agents view mode">
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          className={`theater-modetoggle-btn${value === o.id ? " theater-modetoggle-btn--active" : ""}`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
