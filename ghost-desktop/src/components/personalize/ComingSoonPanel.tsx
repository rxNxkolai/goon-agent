export function ComingSoonPanel({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div className="pz-panel">
      <h3>{title}</h3>
      <p style={{ fontSize: 13, color: "var(--ink-3)", lineHeight: 1.5 }}>{blurb}</p>
    </div>
  );
}
