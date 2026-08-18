/**
 * Vance — Cosmic personality.
 *
 * Atmosphere: deep space. A drifting nebula, three parallax star layers, and
 * hover-revealed constellations.
 *
 * EASTER EGG: "comet + parallax". A single rare comet streaks across the void
 * roughly every 2-3 minutes (rather than the busy shooting-star loop), and the
 * three star layers shift a few pixels opposite the cursor for subtle depth
 * parallax (throttled to one update per frame). Both disabled under reduced
 * motion.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

// ---------- Star layer data (hardcoded, deterministic) ----------

type StarTuple = [number, number, number, number]; // [x, y, r, opacity]

const LAYER1_STARS: StarTuple[] = [
  [45, 67, 0.6, 0.35], [89, 123, 0.7, 0.42], [156, 45, 0.5, 0.30], [234, 89, 0.6, 0.38],
  [312, 156, 0.8, 0.45], [389, 67, 0.5, 0.32], [467, 123, 0.7, 0.40], [534, 45, 0.6, 0.36],
  [612, 156, 0.5, 0.30], [689, 89, 0.8, 0.48], [767, 123, 0.6, 0.38], [834, 67, 0.7, 0.42],
  [912, 156, 0.5, 0.34], [989, 45, 0.6, 0.40], [1067, 123, 0.8, 0.45], [1134, 89, 0.5, 0.30],
  [1212, 156, 0.7, 0.42], [1289, 67, 0.6, 0.36], [1367, 123, 0.5, 0.32], [1434, 89, 0.8, 0.46],
  [67, 234, 0.6, 0.38], [134, 289, 0.7, 0.40], [212, 267, 0.5, 0.32], [289, 345, 0.6, 0.38],
  [367, 289, 0.8, 0.46], [445, 267, 0.5, 0.30], [523, 345, 0.7, 0.42], [600, 289, 0.6, 0.36],
  [678, 267, 0.5, 0.32], [756, 345, 0.8, 0.48], [834, 289, 0.6, 0.38], [912, 267, 0.7, 0.42],
  [989, 345, 0.5, 0.30], [1067, 289, 0.6, 0.38], [1145, 267, 0.8, 0.46], [1223, 345, 0.5, 0.32],
  [1300, 289, 0.7, 0.40], [1378, 267, 0.6, 0.36], [89, 445, 0.5, 0.30], [178, 489, 0.7, 0.42],
  [267, 467, 0.6, 0.38], [356, 545, 0.8, 0.46], [445, 489, 0.5, 0.32], [534, 467, 0.6, 0.38],
  [623, 545, 0.7, 0.40], [712, 489, 0.5, 0.30], [800, 467, 0.8, 0.48], [889, 545, 0.6, 0.38],
  [978, 489, 0.5, 0.32], [1067, 467, 0.7, 0.42], [134, 645, 0.6, 0.36], [256, 689, 0.8, 0.46],
  [378, 667, 0.5, 0.30], [500, 745, 0.7, 0.42], [623, 689, 0.6, 0.38], [745, 667, 0.5, 0.32],
  [867, 745, 0.8, 0.46], [989, 689, 0.6, 0.38], [1112, 667, 0.5, 0.30], [1234, 745, 0.7, 0.42],
];

const LAYER2_STARS: StarTuple[] = [
  [178, 89, 1.0, 0.50], [345, 178, 0.9, 0.42], [512, 267, 1.1, 0.55], [689, 356, 1.0, 0.48],
  [856, 445, 0.9, 0.42], [1023, 534, 1.2, 0.58], [1189, 89, 1.0, 0.46], [267, 267, 0.9, 0.40],
  [445, 445, 1.1, 0.52], [623, 623, 1.0, 0.48], [800, 356, 0.9, 0.44], [978, 534, 1.2, 0.55],
  [1156, 623, 1.0, 0.46], [1334, 178, 0.9, 0.42], [123, 567, 1.1, 0.50], [289, 734, 1.0, 0.48],
  [456, 512, 0.9, 0.42], [623, 789, 1.2, 0.56], [789, 634, 1.0, 0.46], [956, 512, 0.9, 0.42],
  [1123, 789, 1.1, 0.52], [1289, 634, 1.0, 0.48], [89, 378, 0.9, 0.40], [256, 512, 1.2, 0.58],
  [423, 267, 1.0, 0.46], [589, 178, 0.9, 0.42], [756, 89, 1.1, 0.50], [922, 178, 1.0, 0.46],
  [1089, 267, 0.9, 0.42], [1256, 378, 1.2, 0.55], [1423, 512, 1.0, 0.46], [67, 789, 0.9, 0.42],
  [256, 89, 1.1, 0.50], [445, 178, 1.0, 0.46], [623, 267, 0.9, 0.40],
];

const LAYER3_STARS: StarTuple[] = [
  [234, 123, 1.5, 0.55], [489, 234, 1.4, 0.50], [734, 345, 1.6, 0.62], [978, 456, 1.5, 0.58],
  [1223, 567, 1.4, 0.52], [123, 456, 1.7, 0.65], [367, 567, 1.5, 0.55], [612, 678, 1.6, 0.60],
  [856, 789, 1.4, 0.50], [1100, 634, 1.5, 0.55], [1345, 512, 1.7, 0.65], [200, 234, 1.4, 0.50],
  [478, 789, 1.6, 0.62], [756, 512, 1.5, 0.55], [1034, 289, 1.4, 0.50], [1312, 378, 1.7, 0.65],
  [89, 634, 1.5, 0.55], [567, 123, 1.6, 0.60], [845, 234, 1.4, 0.50], [1123, 345, 1.5, 0.55],
];

// ---------- Constellation definitions ----------

interface Constellation {
  id: number;
  name: string;
  lines: Array<[number, number, number, number]>;
  label: string;
  labelPos: [number, number];
  triggerStars: Array<[number, number]>;
  stroke: string;
  staggered?: boolean; // for "Spiral" — draw-on with stagger
}

const CONSTELLATIONS: Constellation[] = [
  {
    id: 0,
    name: "vance-v",
    lines: [
      [350, 120, 480, 200],
      [480, 200, 580, 280],
      [580, 280, 720, 200],
      [720, 200, 840, 120],
    ],
    label: "Vance",
    labelPos: [595, 320],
    triggerStars: [[350, 120], [480, 200], [580, 280], [720, 200], [840, 120]],
    stroke: "rgba(155,106,232,0.5)",
  },
  {
    id: 1,
    name: "hunter",
    lines: [
      [1040, 380, 1100, 430],
      [1100, 430, 1160, 380],
      [1100, 430, 1100, 490],
      [1100, 490, 1060, 540],
      [1100, 490, 1140, 540],
      [1080, 410, 1120, 410],
    ],
    label: "Hunter",
    labelPos: [1100, 580],
    triggerStars: [
      [1040, 380], [1100, 430], [1160, 380], [1100, 490], [1060, 540], [1140, 540], [1080, 410],
    ],
    stroke: "rgba(234,230,244,0.2)",
  },
  {
    id: 2,
    name: "spiral",
    lines: [
      [250, 600, 280, 580],
      [280, 580, 300, 615],
      [300, 615, 260, 640],
      [260, 640, 210, 605],
    ],
    label: "Spiral",
    labelPos: [255, 680],
    triggerStars: [[250, 600], [280, 580], [300, 615], [260, 640], [210, 605]],
    stroke: "rgba(234,230,244,0.18)",
    staggered: true,
  },
  {
    id: 3,
    name: "circuit",
    lines: [
      [760, 620, 840, 620],
      [840, 620, 840, 680],
      [840, 680, 760, 680],
      [760, 680, 760, 620],
      [840, 650, 890, 650],
    ],
    label: "Circuit",
    labelPos: [800, 715],
    triggerStars: [[760, 620], [840, 620], [840, 680], [760, 680], [890, 650]],
    stroke: "rgba(234,230,244,0.18)",
  },
  {
    id: 4,
    name: "key",
    lines: [
      [1200, 170, 1200, 230],
      [1200, 230, 1230, 250],
      [1230, 250, 1200, 230],
      [1200, 230, 1170, 250],
    ],
    label: "The Key",
    labelPos: [1200, 285],
    triggerStars: [[1200, 170], [1200, 230], [1230, 250], [1170, 250]],
    stroke: "rgba(234,230,244,0.18)",
  },
];

// ---------- Ambient constellation layer (always-visible, faint, looping) ----------
// Hand-placed deterministic coords. These quietly twinkle / draw-in on a loop,
// distinct from the hover-revealed CONSTELLATIONS above. Each line carries an
// animation delay so the patterns breathe out of phase with one another.

interface AmbientConstellation {
  id: number;
  /** point list — connected sequentially into faint lines */
  points: Array<[number, number]>;
  /** "draw" = slow stroke draw-in loop; "twinkle" = opacity twinkle loop */
  mode: "draw" | "twinkle";
  delay: number; // seconds — phase offset
}

const AMBIENT_CONSTELLATIONS: AmbientConstellation[] = [
  // A small "V" (Vance) sketched faintly in the upper field.
  {
    id: 0,
    points: [[150, 110], [185, 175], [220, 110]],
    mode: "draw",
    delay: 0,
  },
  // A little dipper / ladle in the upper-right.
  {
    id: 1,
    points: [[1180, 130], [1240, 150], [1290, 120], [1330, 160], [1300, 210], [1250, 230]],
    mode: "draw",
    delay: 5,
  },
  // A quiet triangle low-left that just twinkles.
  {
    id: 2,
    points: [[300, 690], [380, 660], [350, 730], [300, 690]],
    mode: "twinkle",
    delay: 2.5,
  },
];

// Map a star (x,y) to a constellation id if it is within trigger radius.
function constellationForStar(x: number, y: number): number | null {
  for (const c of CONSTELLATIONS) {
    for (const [tx, ty] of c.triggerStars) {
      const dx = tx - x;
      const dy = ty - y;
      if (dx * dx + dy * dy <= 36 * 36) return c.id;
    }
  }
  return null;
}

// ---------- Keyframes ----------

const KEYFRAMES = `
@keyframes cosmicNebulaDrift {
  0%, 100% { transform: translate(0,0); }
  33% { transform: translate(12px,-8px); }
  66% { transform: translate(-8px,12px); }
}
@keyframes cosmicShoot {
  0% { transform: translateX(-100px) translateY(-100px) rotate(-30deg); opacity: 0; width: 0; }
  6% { opacity: 0.8; width: 100px; }
  20% { opacity: 0; width: 0; }
  100% { transform: translateX(120vw) translateY(80vh) rotate(-30deg); opacity: 0; }
}
@keyframes cosmicOrbit {
  from { transform: rotate(0deg) translateX(8px) rotate(0deg); }
  to { transform: rotate(360deg) translateX(8px) rotate(-360deg); }
}
@keyframes cosmicConstellationPulse {
  0%, 100% { opacity: 0.5; }
  50% { opacity: 1; }
}
@keyframes cosmicSpiralDraw {
  from { stroke-dashoffset: 60; }
  to { stroke-dashoffset: 0; }
}
/* Ambient UFO drifting across the sky — long horizontal cross with a gentle bob. */
@keyframes cosmicUfoDrift {
  0%   { transform: translate(-12vw, 0); opacity: 0; }
  8%   { opacity: 0.22; }
  25%  { transform: translate(18vw, -14px); }
  50%  { transform: translate(50vw, 6px); }
  75%  { transform: translate(82vw, -10px); }
  92%  { opacity: 0.22; }
  100% { transform: translate(112vw, 0); opacity: 0; }
}
/* Subtle ambient constellation — gentle perpetual twinkle of the connecting lines. */
@keyframes cosmicAmbientTwinkle {
  0%, 100% { opacity: 0.16; }
  50%      { opacity: 0.4; }
}
/* Ambient constellation slow draw-in loop. */
@keyframes cosmicAmbientDraw {
  0%   { stroke-dashoffset: 140; opacity: 0; }
  18%  { opacity: 0.32; }
  55%  { stroke-dashoffset: 0; opacity: 0.32; }
  82%  { opacity: 0.32; }
  100% { stroke-dashoffset: 0; opacity: 0.12; }
}
`;

// ---------- Easter egg key ----------

const EASTER_EGG_KEY = "vance:easter-egg-v-found";

// ---------- Component ----------

export function CosmicPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();

  const [hoveredConstellation, setHoveredConstellation] = useState<number | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [easterEggFound, setEasterEggFound] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(EASTER_EGG_KEY) !== null;
    } catch {
      return false;
    }
  });

  // Parallax offsets per layer (px in viewBox space; translated via SVG transform).
  const [layer1Offset, setLayer1Offset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [layer2Offset, setLayer2Offset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [layer3Offset, setLayer3Offset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Rare comet (easter egg) — single streak, one key bump per pass.
  const [cometKey, setCometKey] = useState(0);
  const [cometRunning, setCometRunning] = useState(false);

  // Ambient UFO — a low-opacity saucer drifting across the sky on a long random
  // interval (separate from the click reaction). Key bump restarts the drift.
  const [ufoKey, setUfoKey] = useState(0);
  const [ufoRunning, setUfoRunning] = useState(false);

  // Easter egg trigger on Vance V reveal.
  useEffect(() => {
    if (hoveredConstellation === 0 && !easterEggFound) {
      try {
        window.localStorage.setItem(EASTER_EGG_KEY, "1");
        setEasterEggFound(true);
      } catch {
        // ignore
      }
    }
  }, [hoveredConstellation, easterEggFound]);

  // Parallax mousemove listener (rAF throttled).
  useEffect(() => {
    if (reduceMotion) return;

    let rafId: number | null = null;
    let pendingX = 0;
    let pendingY = 0;

    const onMove = (e: MouseEvent): void => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      pendingX = e.clientX - w / 2;
      pendingY = e.clientY - h / 2;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        setLayer1Offset({ x: pendingX * 0.003, y: pendingY * 0.003 });
        setLayer2Offset({ x: pendingX * 0.007, y: pendingY * 0.007 });
        setLayer3Offset({ x: pendingX * 0.012, y: pendingY * 0.012 });
      });
    };

    window.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", onMove);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [reduceMotion]);

  // Rare comet scheduler (~every 2-3 min). Easter egg.
  useEffect(() => {
    if (reduceMotion) return;

    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    const schedule = (initial: number): void => {
      const t0 = setTimeout(function tick() {
        if (cancelled) return;
        setCometKey((k) => k + 1);
        setCometRunning(true);
        const endT = setTimeout(() => {
          if (cancelled) return;
          setCometRunning(false);
          const next = (120 + Math.random() * 60) * 1000; // 120-180s
          const nextT = setTimeout(tick, next);
          timers.push(nextT);
        }, 3500);
        timers.push(endT);
      }, initial);
      timers.push(t0);
    };

    schedule(20 * 1000); // first comet ~20s in

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [reduceMotion]);

  // Ambient UFO scheduler — first pass ~25s in, then every ~30-60s. Disabled
  // under reduced motion. Next interval picked with Math.random() INSIDE the
  // timeout callback (never during render).
  useEffect(() => {
    if (reduceMotion) return;

    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const DRIFT_MS = 14000; // matches the cosmicUfoDrift animation duration

    const schedule = (initial: number): void => {
      const t0 = setTimeout(function tick() {
        if (cancelled) return;
        setUfoKey((k) => k + 1);
        setUfoRunning(true);
        const endT = setTimeout(() => {
          if (cancelled) return;
          setUfoRunning(false);
          const next = (30 + Math.random() * 30) * 1000; // 30-60s
          const nextT = setTimeout(tick, next);
          timers.push(nextT);
        }, DRIFT_MS);
        timers.push(endT);
      }, initial);
      timers.push(t0);
    };

    schedule(25 * 1000); // first UFO ~25s in

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [reduceMotion]);

  // Hover handlers.
  const onConstellationEnter = (id: number): void => {
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    setHoveredConstellation(id);
  };

  const onConstellationLeave = (): void => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    clearTimerRef.current = setTimeout(() => {
      setHoveredConstellation(null);
      clearTimerRef.current = null;
    }, 200);
  };

  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);

  // Helper to render a star layer SVG with parallax transform.
  const renderStarLayer = (
    stars: StarTuple[],
    offset: { x: number; y: number },
    keyPrefix: string
  ): ReactElement => {
    return (
      <svg
        width="100vw"
        height="100vh"
        viewBox="0 0 1440 800"
        preserveAspectRatio="xMidYMid slice"
        style={{
          position: "absolute",
          inset: 0,
          width: "100vw",
          height: "100vh",
          pointerEvents: "none",
          transform: `translate(${offset.x}px, ${offset.y}px)`,
          transition: reduceMotion ? "none" : "transform 0.1s linear",
        }}
      >
        {stars.map(([x, y, r, o], i) => {
          const cId = constellationForStar(x, y);
          const interactive = cId !== null;
          const groupStyle: CSSProperties = {
            pointerEvents: interactive ? "auto" : "none",
            cursor: interactive ? "pointer" : "default",
          };
          return (
            <g
              key={`${keyPrefix}-${i}`}
              style={groupStyle}
              onMouseEnter={interactive ? () => onConstellationEnter(cId as number) : undefined}
              onMouseLeave={interactive ? onConstellationLeave : undefined}
            >
              <circle cx={x} cy={y} r={r} fill="#EAE6F4" opacity={o} />
            </g>
          );
        })}
      </svg>
    );
  };

  // Ambient constellation layer — faint, always-visible, gently looping.
  // Rendered BEHIND the parallax stars (subtle premium backdrop).
  const renderAmbientConstellations = (): ReactElement => (
    <svg
      width="100vw"
      height="100vh"
      viewBox="0 0 1440 800"
      preserveAspectRatio="xMidYMid slice"
      style={{
        position: "absolute",
        inset: 0,
        width: "100vw",
        height: "100vh",
        pointerEvents: "none",
      }}
    >
      {AMBIENT_CONSTELLATIONS.map((c) => {
        // Build sequential line segments from the point list.
        const segments: Array<[number, number, number, number]> = [];
        for (let i = 0; i < c.points.length - 1; i++) {
          const [x1, y1] = c.points[i];
          const [x2, y2] = c.points[i + 1];
          segments.push([x1, y1, x2, y2]);
        }
        return (
          <g key={`cosmic-ambient-${c.id}`}>
            {segments.map(([x1, y1, x2, y2], i) => {
              const lineStyle: CSSProperties = reduceMotion
                ? { opacity: 0.16 }
                : c.mode === "draw"
                  ? {
                      strokeDasharray: 140,
                      strokeDashoffset: 140,
                      animation: "cosmicAmbientDraw 11s ease-in-out infinite",
                      animationDelay: `${c.delay + i * 0.6}s`,
                    }
                  : {
                      animation: "cosmicAmbientTwinkle 6s ease-in-out infinite",
                      animationDelay: `${c.delay + i * 0.4}s`,
                    };
              return (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="rgba(155,106,232,0.35)"
                  strokeWidth={0.5}
                  strokeLinecap="round"
                  style={lineStyle}
                />
              );
            })}
            {/* faint vertices */}
            {c.points.map(([px, py], i) => (
              <circle
                key={`p-${i}`}
                cx={px}
                cy={py}
                r={0.9}
                fill="rgba(234,230,244,0.45)"
              />
            ))}
          </g>
        );
      })}
    </svg>
  );

  // Constellation lines + labels overlay (above star layers).
  const renderConstellations = (): ReactElement => (
    <svg
      width="100vw"
      height="100vh"
      viewBox="0 0 1440 800"
      preserveAspectRatio="xMidYMid slice"
      style={{
        position: "absolute",
        inset: 0,
        width: "100vw",
        height: "100vh",
        pointerEvents: "none",
      }}
    >
      {CONSTELLATIONS.map((c) => {
        const active = hoveredConstellation === c.id;
        const isV = c.id === 0;

        // Group reveal opacity. The Vance V also pulses once after reveal.
        const groupStyle: CSSProperties = {
          opacity: active ? 1 : 0,
          transition: active ? "opacity 400ms ease-in" : "opacity 600ms ease-out",
          animation: active && isV && !reduceMotion
            ? "cosmicConstellationPulse 1s ease-in-out 400ms 1"
            : undefined,
        };

        return (
          <g key={`cosmic-c-${c.id}`} style={groupStyle}>
            {c.lines.map(([x1, y1, x2, y2], i) => {
              const staggerStyle: CSSProperties = c.staggered && active && !reduceMotion
                ? {
                    strokeDasharray: 60,
                    strokeDashoffset: 60,
                    animation: "cosmicSpiralDraw 600ms ease-out forwards",
                    animationDelay: `${i * 0.3}s`,
                  }
                : {};
              return (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={c.stroke}
                  strokeWidth={isV ? 0.8 : 0.5}
                  style={staggerStyle}
                />
              );
            })}
            <text
              x={c.labelPos[0]}
              y={c.labelPos[1]}
              style={{
                fontFamily: "'Geist Mono', monospace",
                fontSize: isV ? 11 : 10,
                fill: isV ? "rgba(155,106,232,0.7)" : "rgba(234,230,244,0.6)",
              }}
              textAnchor="middle"
            >
              {isV && easterEggFound ? "You found it." : c.label}
            </text>
          </g>
        );
      })}
    </svg>
  );

  return (
    <div
      aria-hidden="false"
      style={{
        position: "fixed",
        inset: 0,
        pointerEvents: "none",
        zIndex: 1,
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />

      {/* Nebula */}
      <svg
        width="100vw"
        height="100vh"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        style={{
          position: "absolute",
          inset: 0,
          width: "100vw",
          height: "100vh",
          pointerEvents: "none",
          animation: reduceMotion ? "none" : "cosmicNebulaDrift 120s ease-in-out infinite",
        }}
      >
        <defs>
          <radialGradient id="nebula-1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(155,106,232,0.06)" />
            <stop offset="100%" stopColor="rgba(155,106,232,0)" />
          </radialGradient>
          <radialGradient id="nebula-2" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(100,60,200,0.04)" />
            <stop offset="100%" stopColor="rgba(100,60,200,0)" />
          </radialGradient>
        </defs>
        <ellipse cx="25" cy="70" rx="40" ry="30" fill="url(#nebula-1)" />
        <ellipse cx="75" cy="30" rx="30" ry="25" fill="url(#nebula-2)" />
      </svg>

      {/* Ambient UFO — low-opacity saucer drifting across the sky, BEHIND the stars */}
      {!reduceMotion && (
        <div
          key={`ufo-amb-${ufoKey}`}
          style={{
            position: "absolute",
            top: "18%",
            left: 0,
            pointerEvents: "none",
            zIndex: 0,
            opacity: 0,
            willChange: "transform, opacity",
            animation: ufoRunning ? "cosmicUfoDrift 14s ease-in-out forwards" : "none",
          }}
        >
          <svg width="34" height="20" viewBox="0 0 34 20" aria-hidden="true">
            {/* Saucer body — cyan/violet tint */}
            <ellipse cx="17" cy="13" rx="15" ry="5" fill="#5EF0E0" opacity="0.6" />
            {/* Dome — violet */}
            <ellipse cx="17" cy="10" rx="7.5" ry="5" fill="#9B6AE8" opacity="0.5" />
            {/* Light dots */}
            <circle cx="8" cy="13.5" r="1.1" fill="#EAE6F4" opacity="0.7" />
            <circle cx="17" cy="14.5" r="1.1" fill="#EAE6F4" opacity="0.7" />
            <circle cx="26" cy="13.5" r="1.1" fill="#EAE6F4" opacity="0.7" />
          </svg>
        </div>
      )}

      {/* Ambient constellation layer — faint, looping, behind the parallax stars */}
      {renderAmbientConstellations()}

      {/* Star layers (3 parallax depths) */}
      {renderStarLayer(LAYER1_STARS, reduceMotion ? { x: 0, y: 0 } : layer1Offset, "L1")}
      {renderStarLayer(LAYER2_STARS, reduceMotion ? { x: 0, y: 0 } : layer2Offset, "L2")}
      {renderStarLayer(LAYER3_STARS, reduceMotion ? { x: 0, y: 0 } : layer3Offset, "L3")}

      {/* Constellation lines + labels */}
      {renderConstellations()}

      {/* Comet (easter egg) — single, rare streak */}
      {!reduceMotion && (
        <div
          key={`comet-${cometKey}`}
          style={{
            position: "absolute",
            top: "12%",
            left: "30%",
            height: 1.5,
            width: 0,
            background:
              "linear-gradient(to right, transparent, rgba(94,240,224,0.85), rgba(234,230,244,0.4), transparent)",
            opacity: 0,
            pointerEvents: "none",
            animation: cometRunning ? "cosmicShoot 3.5s linear forwards" : "none",
          }}
        />
      )}

      {/* Quarter-circle arc — bottom-left, full-bleed (viewport-relative). Chrome sits above at higher z-index. */}
      <svg
        width="300"
        height="300"
        viewBox="0 0 300 300"
        fill="none"
        style={{ position: "fixed", bottom: 0, left: 0, pointerEvents: "none", zIndex: 1 }}
      >
        <path
          d="M 0 300 Q 0 0 300 0"
          fill="none"
          stroke="rgba(160,100,255,0.08)"
          strokeWidth="1.5"
        />
        <circle cx={40} cy={240} r={1} fill="rgba(200,160,255,0.4)" />
        <circle cx={80} cy={270} r={1} fill="rgba(200,160,255,0.3)" />
      </svg>

    </div>
  );
}
