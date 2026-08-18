/**
 * EffortDial — the effort selector (engine primitive).
 * Nikolai 2026-07-17: wheel to step, and a popup under the button with a
 * personality per level: its own color, icon, text effect, and a one-shot
 * burst on pick. Low is a feather, balanced is equilibrium, max burns.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { IconFeather, IconFlame, IconYinYang } from "@tabler/icons-react";
import { EFFORT_LEVELS, effortFromWheel, type EffortLevel } from "./engineLogic";

interface Props {
  value: EffortLevel;
  onChange: (level: EffortLevel) => void;
}

const LEVELS: Record<EffortLevel, {
  label: string;
  hint: string;
  color: string;
  Icon: typeof IconFeather;
  textClass: string;
  popClass: string;
}> = {
  low: {
    label: "Low", hint: "Quick pass, cheapest", color: "#8E9EB8",
    Icon: IconFeather, textClass: "eng-fxtext-low", popClass: "eng-pop-low",
  },
  balanced: {
    label: "Balanced", hint: "The default", color: "var(--ink)",
    Icon: IconYinYang, textClass: "eng-fxtext-bal", popClass: "eng-pop-bal",
  },
  max: {
    label: "Max", hint: "Slow and thorough", color: "#E8B04B",
    Icon: IconFlame, textClass: "eng-fxtext-max", popClass: "eng-pop-max",
  },
};

export function EffortDial({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [pop, setPop] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popTimer = useRef<number | null>(null);

  // Wheel steps the level; non-passive so the page never scrolls under it.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const next = effortFromWheel(value, e.deltaY);
      if (next !== value) burst(next);
      onChange(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, onChange]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => () => { if (popTimer.current) window.clearTimeout(popTimer.current); }, []);

  const burst = (level: EffortLevel) => {
    setPop(LEVELS[level].popClass);
    if (popTimer.current) window.clearTimeout(popTimer.current);
    popTimer.current = window.setTimeout(() => setPop(null), 520);
  };

  const pick = useCallback((level: EffortLevel) => {
    burst(level);
    onChange(level);
    setOpen(false);
  }, [onChange]);

  const cur = LEVELS[value];
  const CurIcon = cur.Icon;

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        className={`eng-sel2 ${pop ?? ""}`}
        title="Effort · scroll to change, click to pick"
        aria-label={`Effort: ${cur.label}. Scroll to change, click to pick.`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <CurIcon size={13} stroke={1.9} style={{ color: cur.color }} />
        <span className={cur.textClass}>{cur.label}</span>
      </button>

      {open && (
        <div className="eng-menu" role="listbox" aria-label="Effort level">
          {[...EFFORT_LEVELS].reverse().map((level) => {
            const cfg = LEVELS[level];
            const Icon = cfg.Icon;
            return (
              <button
                key={level}
                type="button"
                role="option"
                aria-selected={level === value}
                className="eng-menuopt"
                onClick={() => pick(level)}
              >
                <Icon size={14} stroke={1.9} style={{ color: cfg.color }} />
                <span className={cfg.textClass} style={{ fontWeight: level === value ? 500 : 400 }}>{cfg.label}</span>
                <span className="eng-menuopt-hint">{cfg.hint}</span>
                {level === value && <span style={{ color: cfg.color }}>✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
