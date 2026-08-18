/**
 * Vance — Ocean personality.
 *
 * Atmosphere: underwater deep-focus. Slow caustic light drifting from the
 * surface, rising bubbles with gentle sway arcs, a slow school of fish
 * silhouettes, and a hidden easter egg.
 *
 * EASTER EGG: "bioluminescent bloom". Tap/click anywhere on the page and a
 * soft teal radial glow blooms and fades at the pointer position. On first
 * bloom the moment is persisted in localStorage. Disabled under reduced motion.
 *
 * (Boo himself is mounted globally by <BooDock>; this component only owns the
 * ambient ocean atmosphere + the bloom easter egg.)
 */
import { useEffect, useRef, useState, useCallback } from "react";
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

// ---------- Bubble data (hardcoded, deterministic) ----------
// Each bubble: [left vw, duration s, delay s, size px, sway amplitude px, sway phase deg]
type BubbleTuple = [number, number, number, number, number, number];

const BUBBLES: BubbleTuple[] = [
  [  8, 26, 0.0,  6, 14, 0  ],
  [ 18, 34, 6.8,  4, 10, 72 ],
  [ 30, 22, 12.1, 7, 18, 144],
  [ 44, 38, 3.5,  5, 12, 216],
  [ 57, 29, 18.2, 6, 16, 288],
  [ 68, 41, 9.0,  4,  8, 36 ],
  [ 79, 25, 14.7, 7, 20, 108],
  [ 90, 33, 1.4,  5, 12, 180],
];

// ---------- Fish school data (hardcoded, deterministic) ----------
// Each school: [topVh, duration s, delay s, scale, direction 1|-1]
// Fish swim from offscreen right-to-left (or left-to-right) over a long duration,
// then the loop repeats with a very long delay so it feels rare.
type SchoolTuple = [number, number, number, number, 1 | -1];

const SCHOOLS: SchoolTuple[] = [
  [ 28, 48, 0,    0.85,  1],  // mid-depth, slow, rtl, starts immediately
  [ 62, 56, 22,   0.70, -1],  // lower depth, slightly slower, ltr, delayed
];

// Fish silhouette path — a simple, tasteful 24×8 fish shape
// pointing right; flip with scaleX(-1) for left-to-right swim.
const FISH_PATH = "M22 4 C18 1 10 0 4 4 C10 4 10 4 6 7 C10 4 18 7 22 4 Z M22 4 L24 1 M22 4 L24 7";

// Tight school formation — relative (dx, dy) offsets from the school origin.
// 5 fish in a loose chevron.
const SCHOOL_OFFSETS: Array<[number, number]> = [
  [0,   0 ],
  [18, -6 ],
  [18,  6 ],
  [36, -3 ],
  [36,  3 ],
];

// ---------- Keyframes ----------

const KEYFRAMES = `
@keyframes oceanCausticDrift1 {
  0%, 100% { transform: translate(0, 0) scale(1); }
  30%       { transform: translate(18px, 25px) scale(1.04); }
  65%       { transform: translate(-14px, 40px) scale(0.97); }
}
@keyframes oceanCausticDrift2 {
  0%, 100% { transform: translate(0, 0) scale(1); }
  40%       { transform: translate(-22px, 30px) scale(1.03); }
  75%       { transform: translate(16px, 50px) scale(0.98); }
}
@keyframes oceanBubbleRise {
  0%   { transform: translateY(0);      opacity: 0;   }
  6%   { opacity: 0.9; }
  92%  { opacity: 0.7; }
  100% { transform: translateY(-100vh); opacity: 0;   }
}
@keyframes oceanBubbleSway {
  0%, 100% { transform: translateX(0); }
  50%      { transform: translateX(var(--sway-amp, 12px)); }
}
@keyframes oceanFishSchool {
  0%   { transform: translateX(110vw); }
  100% { transform: translateX(-30vw); }
}
@keyframes oceanFishSchoolLtr {
  0%   { transform: translateX(-30vw); }
  100% { transform: translateX(110vw); }
}
@keyframes oceanBloomIn {
  0%   { transform: translate(-50%, -50%) scale(0);   opacity: 0.5; }
  60%  { transform: translate(-50%, -50%) scale(1);   opacity: 0.4; }
  100% { transform: translate(-50%, -50%) scale(1.2); opacity: 0;   }
}
`;

// ---------- Easter egg key ----------

const EASTER_EGG_KEY = "vance:easter-egg-ocean-found";

// ---------- Bloom type ----------

interface Bloom {
  id: number;
  x: number;
  y: number;
}

// ---------- Component ----------

let _bloomSeq = 0;

export function OceanPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();

  const [easterEggFound, setEasterEggFound] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(EASTER_EGG_KEY) !== null;
    } catch {
      return false;
    }
  });

  const [blooms, setBlooms] = useState<Bloom[]>([]);
  const bloomTimers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  // Persist easter egg on first bloom.
  const markFound = useCallback((): void => {
    if (easterEggFound) return;
    try {
      window.localStorage.setItem(EASTER_EGG_KEY, "1");
    } catch {
      // ignore
    }
    setEasterEggFound(true);
  }, [easterEggFound]);

  // Bloom pointerdown listener (on window; overlay is pointer-events:none).
  useEffect(() => {
    if (reduceMotion) return;

    let rafId: number | null = null;
    let pendingEvent: PointerEvent | null = null;

    const onPointerDown = (e: PointerEvent): void => {
      pendingEvent = e;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!pendingEvent) return;
        const { clientX, clientY } = pendingEvent;
        pendingEvent = null;

        const id = ++_bloomSeq;
        setBlooms((prev) => [...prev, { id, x: clientX, y: clientY }]);
        markFound();

        const t = setTimeout(() => {
          setBlooms((prev) => prev.filter((b) => b.id !== id));
          bloomTimers.current.delete(id);
        }, 950);
        bloomTimers.current.set(id, t);
      });
    };

    window.addEventListener("pointerdown", onPointerDown, { passive: true });

    // Capture ref value for cleanup (satisfies react-hooks/exhaustive-deps).
    const timers = bloomTimers.current;
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      if (rafId !== null) cancelAnimationFrame(rafId);
      // Clear all pending bloom removal timers.
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, [reduceMotion, markFound]);

  return (
    <div
      aria-hidden="true"
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1 }}
    >
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />

      {/* ── Caustic surface light ─────────────────────────────────────────── */}
      {!reduceMotion && (
        <>
          {/* Blob 1 — wide band near the top, drifting slowly downward */}
          <div
            style={{
              position: "absolute",
              top: "-10vh",
              left: "10vw",
              width: "80vw",
              height: "55vh",
              background:
                "radial-gradient(ellipse 60% 50% at 50% 30%, rgba(94,240,224,0.07) 0%, transparent 70%)",
              animation: "oceanCausticDrift1 50s ease-in-out infinite",
              pointerEvents: "none",
            }}
          />
          {/* Blob 2 — secondary caustic band, offset timing */}
          <div
            style={{
              position: "absolute",
              top: "-5vh",
              left: "25vw",
              width: "60vw",
              height: "45vh",
              background:
                "radial-gradient(ellipse 55% 45% at 55% 40%, rgba(45,212,212,0.06) 0%, transparent 70%)",
              animation: "oceanCausticDrift2 65s ease-in-out infinite",
              animationDelay: "-18s",
              pointerEvents: "none",
            }}
          />
        </>
      )}

      {/* ── Rising bubbles ────────────────────────────────────────────────── */}
      {!reduceMotion && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            overflow: "hidden",
          }}
        >
          {BUBBLES.map(([leftVw, dur, delay, size, swayAmp], i) => (
            /* Outer: handles vertical rise */
            <div
              key={`bubble-${i}`}
              style={{
                position: "absolute",
                left: `${leftVw}vw`,
                bottom: 0,
                width: size,
                height: size,
                animation: `oceanBubbleRise ${dur}s linear infinite`,
                animationDelay: `${delay}s`,
                opacity: 0,
              }}
            >
              {/* Inner: handles horizontal sway */}
              <div
                style={{
                  position: "relative",
                  width: size,
                  height: size,
                  animation: `oceanBubbleSway ${dur * 0.38}s ease-in-out infinite`,
                  animationDelay: `${delay}s`,
                  ["--sway-amp" as string]: `${swayAmp}px`,
                }}
              >
                {/* Bubble circle */}
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: "50%",
                    border: "1px solid rgba(94,240,224,0.55)",
                    background: "rgba(94,240,224,0.04)",
                  }}
                />
                {/* Specular highlight */}
                <div
                  style={{
                    position: "absolute",
                    top: "18%",
                    left: "22%",
                    width: "28%",
                    height: "22%",
                    borderRadius: "50%",
                    background: "rgba(200,255,250,0.55)",
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── School of fish ────────────────────────────────────────────────── */}
      {!reduceMotion && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            overflow: "hidden",
          }}
        >
          {SCHOOLS.map(([topVh, dur, delay, scale, dir], si) => (
            <div
              key={`school-${si}`}
              style={{
                position: "absolute",
                top: `${topVh}vh`,
                left: 0,
                width: "100%",
                height: 0,
                animation: dir === 1
                  ? `oceanFishSchool ${dur}s linear ${delay}s infinite`
                  : `oceanFishSchoolLtr ${dur}s linear ${delay}s infinite`,
              }}
            >
              {/* dir=-1 (ltr) flips the whole group so fish face the right direction */}
              <svg
                width={120 * scale}
                height={32 * scale}
                viewBox="0 0 120 32"
                style={{
                  overflow: "visible",
                  transform: dir === -1 ? "scaleX(-1)" : undefined,
                }}
                aria-hidden="true"
              >
                {SCHOOL_OFFSETS.map(([dx, dy], fi) => (
                  <path
                    key={`fish-${si}-${fi}`}
                    d={FISH_PATH}
                    fill="rgba(94,240,224,0.18)"
                    stroke="rgba(94,240,224,0.32)"
                    strokeWidth="0.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    transform={`translate(${dx}, ${dy + 8}) scale(${scale})`}
                  />
                ))}
              </svg>
            </div>
          ))}
        </div>
      )}

      {/* ── Bioluminescent bloom easter egg ───────────────────────────────── */}
      {blooms.map((bloom) => (
        <div
          key={bloom.id}
          style={{
            position: "fixed",
            left: bloom.x,
            top: bloom.y,
            width: 120,
            height: 120,
            borderRadius: "50%",
            background:
              "radial-gradient(circle, rgba(94,240,224,0.28) 0%, rgba(45,212,212,0.12) 40%, transparent 70%)",
            pointerEvents: "none",
            animation: "oceanBloomIn 0.9s ease-out forwards",
            // translateX/Y -50% is inside the keyframe so left/top is the origin
          }}
        />
      ))}
    </div>
  );
}
