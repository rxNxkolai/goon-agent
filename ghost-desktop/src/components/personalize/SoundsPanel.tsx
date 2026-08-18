import { useEffect, useState } from "react";
import { audioManager, type ChimeName } from "../../lib/audio/AudioManager";

const TESTS: { name: ChimeName; label: string; blurb: string }[] = [
  { name: "complete", label: "Complete", blurb: "When a task finishes" },
  { name: "approval", label: "Approval", blurb: "When Vance needs you" },
  { name: "blip", label: "Blip", blurb: "Boo acknowledgement" },
  { name: "error", label: "Error", blurb: "Something went wrong" },
];

export function SoundsPanel() {
  const [enabled, setEnabled] = useState(() => audioManager.isEnabled());
  const [volume, setVolume] = useState(() => audioManager.getVolume());

  // Mirror any external changes (e.g. another surface toggling sound).
  useEffect(
    () =>
      audioManager.subscribe((s) => {
        setEnabled(s.enabled);
        setVolume(s.volume);
      }),
    []
  );

  const toggle = () => {
    const next = !enabled;
    audioManager.setEnabled(next);
    if (next) audioManager.playChime("blip"); // immediate confirmation on enable
  };

  const onVolume = (v: number) => {
    audioManager.setVolume(v);
    audioManager.playChime("blip"); // audible preview while dragging
  };

  return (
    <div className="pz-panel">
      <h3>Sounds</h3>
      <p style={{ fontSize: 13, color: "var(--ink-3)", lineHeight: 1.5, margin: "0 0 4px" }}>
        Soft chimes for the moments that matter. Generated live, no downloads.
      </p>

      <div className="pz-toggle-row">
        <span className="pz-field-label" style={{ margin: 0 }}>
          Enable sounds
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Enable sounds"
          className={`pz-switch${enabled ? " pz-switch--on" : ""}`}
          onClick={toggle}
        >
          <span className="pz-switch-knob" />
        </button>
      </div>

      <div className="pz-field-label">Volume</div>
      <input
        className="pz-slider"
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={volume}
        disabled={!enabled}
        aria-label="Sound volume"
        onChange={(e) => onVolume(Number(e.target.value))}
      />

      <div className="pz-field-label">Test chimes</div>
      <div className="pz-grid2">
        {TESTS.map((t) => (
          <button
            key={t.name}
            type="button"
            className="pz-opt"
            title={t.blurb}
            disabled={!enabled}
            onClick={() => audioManager.playChime(t.name)}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}
