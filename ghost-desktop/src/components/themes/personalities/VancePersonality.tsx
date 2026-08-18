/**
 * Vance — blank-canvas personality.
 *
 * Atmosphere: near-empty. A breathing corner dot + a barely-there radial
 * vignette for depth. Maximum restraint — this is the "clean slate" theme.
 *
 * EASTER EGG: "V-mark". Triple-click anywhere on the canvas and the geometric
 * Vance V (path M6 6 L16 26 L26 6) is drawn as a hairline at the click point,
 * then fades out over ~1.2s. Disabled under reduced motion.
 *
 * (Boo himself is mounted globally by <BooDock>; this component only owns the
 * minimal atmosphere + the V-mark easter egg.)
 */
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import { useMultiClick, useTransientList, type Point } from "../useThemeEasterEgg";
import type { CSSProperties, ReactElement } from "react";

const KEYFRAMES = `@keyframes vanceBreatheDot {
  0%, 100% { opacity: 0.04; transform: scale(1); }
  50% { opacity: 0.12; transform: scale(1.15); }
}
@keyframes vanceVMark {
  0% { opacity: 0; transform: scale(0.92); }
  18% { opacity: 0.22; transform: scale(1); }
  100% { opacity: 0; transform: scale(1.04); }
}`;

const V_TTL = 1200;

export function VancePersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();
  const { items: marks, push } = useTransientList<Point>(V_TTL);

  useMultiClick(!reduceMotion, 3, 600, (p) => push(p));

  const dotStyle: CSSProperties = {
    position: "fixed",
    right: 48,
    bottom: 48,
    width: 8,
    height: 8,
    borderRadius: "50%",
    background: "var(--ink)",
    ...(reduceMotion
      ? { opacity: 0.08 }
      : {
          opacity: 0.04,
          animation: "vanceBreatheDot 6s ease-in-out infinite",
          transformOrigin: "center",
          willChange: "opacity, transform",
        }),
  };

  return (
    <div
      aria-hidden
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1 }}
    >
      {!reduceMotion && <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />}

      {/* Barely-there vignette for depth (still even under reduced motion) */}
      <div
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: "none",
          background:
            "radial-gradient(120% 120% at 50% 42%, transparent 58%, color-mix(in srgb, var(--ink) 6%, transparent) 100%)",
        }}
      />

      <div style={dotStyle} />

      {/* Easter egg: hairline V drawn at the triple-click point */}
      {marks.map((m) => (
        <svg
          key={m.id}
          width={32}
          height={32}
          viewBox="0 0 32 32"
          fill="none"
          style={{
            position: "fixed",
            left: m.x - 16,
            top: m.y - 16,
            pointerEvents: "none",
            transformOrigin: "center",
            animation: `vanceVMark ${V_TTL}ms ease-out forwards`,
          }}
        >
          <path
            d="M6 6 L16 26 L26 6"
            stroke="var(--ink)"
            strokeWidth={1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ))}
    </div>
  );
}
