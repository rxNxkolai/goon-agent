/**
 * Vance — Night personality.
 *
 * Atmosphere: a deep, intentional starfield with hover-revealed
 * constellations (a quiet "night sky" room), a soft drifting Milky-Way
 * band, and hero-star glow accents.
 *
 * EASTER EGG: "shooting star". About once every 90-150s a single star streaks
 * diagonally across the sky and fades — a rare detail you only catch if you're
 * looking. Pressing the spacebar summons one on demand. Disabled under reduced
 * motion.
 *
 * SIGNATURE: faint hand-placed constellations (always drawn, gentle twinkle on
 * their connecting lines) PLUS a quiet "make a wish" beat — on a long random
 * interval one anchor star brightens and a small constellation softly connects
 * and pulses, then settles back. Calmer and more contemplative than cosmic's
 * comet: night is the room you sit in, not the show you watch.
 *
 * BOO: Gazes UP at the night sky (lookup pose), hands behind head, idle float.
 * Click him mid-visit to watch him lunge for a falling star and miss.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

// ---------- Star position data (hardcoded, intentional layout) ----------

type StarTuple = [number, number, number]; // [x, y, baseOpacity]

const SMALL_STARS: StarTuple[] = [
  [245, 45, 0.35], [312, 78, 0.30], [456, 23, 0.40], [589, 67, 0.28],
  [723, 34, 0.42], [834, 89, 0.30], [967, 45, 0.38], [1102, 23, 0.32],
  [1234, 67, 0.40], [1356, 34, 0.28], [1423, 78, 0.35], [178, 123, 0.30],
  [345, 156, 0.38], [512, 134, 0.32], [678, 167, 0.40], [812, 145, 0.28],
  [934, 178, 0.35], [1056, 134, 0.42], [1189, 167, 0.30], [1312, 145, 0.38],
  [1398, 123, 0.32], [234, 234, 0.40], [389, 267, 0.28], [534, 245, 0.35],
  [689, 278, 0.30], [823, 256, 0.42], [945, 234, 0.32], [1067, 267, 0.38],
  [1189, 245, 0.30], [1312, 278, 0.40], [267, 345, 0.28], [412, 378, 0.35],
  [556, 356, 0.32], [712, 389, 0.40], [845, 367, 0.30], [978, 345, 0.38],
  [1089, 378, 0.32], [1223, 356, 0.42], [1345, 389, 0.28], [289, 456, 0.35],
  [434, 423, 0.30], [578, 456, 0.38], [734, 434, 0.32], [867, 467, 0.40],
  [989, 445, 0.28], [1112, 423, 0.35], [1234, 456, 0.32], [1367, 434, 0.42],
  [289, 534, 0.30], [456, 567, 0.38],
];

const MEDIUM_STARS: StarTuple[] = [
  [267, 56, 0.50], [478, 89, 0.42], [634, 45, 0.48], [789, 78, 0.40],
  [912, 56, 0.52], [1045, 89, 0.45], [1178, 56, 0.50], [1312, 89, 0.42],
  [1434, 67, 0.48], [234, 178, 0.45], [456, 145, 0.50], [623, 178, 0.42],
  [789, 156, 0.48], [934, 189, 0.40], [1067, 167, 0.52], [1200, 145, 0.45],
  [1334, 178, 0.50], [278, 289, 0.42], [523, 256, 0.48], [734, 289, 0.40],
  [945, 267, 0.52],
];

const LARGE_STARS: StarTuple[] = [
  [389, 34, 0.60], [723, 67, 0.55], [1056, 45, 0.62], [1312, 78, 0.50],
  [312, 189, 0.58], [678, 156, 0.65], [1089, 189, 0.52], [1389, 145, 0.55],
];

// Hero stars — brightest, with radial glow (subset of LARGE_STARS indexes)
// Three "anchor" stars that feel like Vega / Sirius / Deneb equivalents.
const HERO_STAR_INDEXES = [2, 5, 0]; // indexes into LARGE_STARS

// Twinkle assignments: indexes into MEDIUM_STARS
const TWINKLE_MEDIUM_INDEXES = [0, 3, 6, 9, 12, 15, 18, 1, 4, 7, 10, 13, 16, 19, 2];
// Larger-star twinkle — slower, more majestic
const TWINKLE_LARGE_INDEXES = [1, 3, 5, 7]; // indexes into LARGE_STARS
const TWINKLE_DURATIONS = [3.5, 4.2, 5.1, 3.8, 4.7, 5.3, 3.2, 4.5, 5.8, 3.9, 4.1, 5.5, 3.6, 4.8, 5.2];
const TWINKLE_LARGE_DURATIONS = [6.8, 7.5, 8.2, 6.2];

// ---------- Constellation definitions ----------

interface Constellation {
  id: number;
  name: string;
  lines: Array<[number, number, number, number]>; // [x1,y1,x2,y2]
  label: string;
  labelPos: [number, number];
  triggerStars: Array<[number, number]>; // star positions that activate this constellation
}

const CONSTELLATIONS: Constellation[] = [
  {
    id: 0,
    name: "vance-v",
    lines: [
      [389, 34, 678, 156],
      [678, 156, 1056, 45],
    ],
    label: "Vance",
    labelPos: [700, 140],
    triggerStars: [[389, 34], [678, 156], [1056, 45]],
  },
  {
    id: 1,
    name: "agent",
    lines: [
      [1312, 89, 1312, 156],
      [1312, 156, 1234, 189],
      [1234, 189, 1389, 189],
      [1389, 189, 1312, 156],
      [1312, 156, 1312, 245],
    ],
    label: "The Agent",
    labelPos: [1310, 200],
    triggerStars: [[1312, 89]],
  },
  {
    id: 2,
    name: "compass",
    lines: [
      [267, 56, 312, 89],
      [312, 89, 267, 134],
      [267, 134, 223, 89],
      [223, 89, 267, 56],
    ],
    label: "The Compass",
    labelPos: [267, 100],
    triggerStars: [[267, 56]],
  },
  {
    id: 3,
    name: "key",
    lines: [
      [789, 78, 789, 145],
      [789, 145, 834, 167],
      [834, 167, 789, 145],
      [789, 145, 745, 167],
    ],
    label: "The Key",
    labelPos: [790, 140],
    triggerStars: [[789, 78]],
  },
];

// ---------- Signature constellation layer (always faintly drawn) ----------
//
// Distinct from the hover-revealed CONSTELLATIONS above: these are the quiet
// "night sky" patterns that are softly visible at all times and that the
// "make a wish" beat pulses. Hand-placed (intentional, hardcoded coords).
// Each has one anchor star that brightens during a wish.

interface SignatureConstellation {
  id: number;
  // anchor star — the one that brightens during a wish
  anchor: [number, number];
  // other vertices in the pattern
  points: Array<[number, number]>;
  // connecting lines [x1,y1,x2,y2]
  lines: Array<[number, number, number, number]>;
}

const SIGNATURE_CONSTELLATIONS: SignatureConstellation[] = [
  // A gentle dipper-like arc, upper-left quadrant.
  {
    id: 0,
    anchor: [389, 34],
    points: [[267, 56], [478, 89], [312, 189], [223, 89]],
    lines: [
      [389, 34, 478, 89],
      [478, 89, 312, 189],
      [389, 34, 267, 56],
      [267, 56, 223, 89],
    ],
  },
  // A quiet triangle "kite", centre-right.
  {
    id: 1,
    anchor: [1056, 45],
    points: [[912, 56], [1178, 56], [1067, 167]],
    lines: [
      [1056, 45, 912, 56],
      [1056, 45, 1178, 56],
      [912, 56, 1067, 167],
      [1178, 56, 1067, 167],
    ],
  },
  // A small lyre/crossbar, lower-centre — the softest of the three.
  {
    id: 2,
    anchor: [678, 156],
    points: [[523, 256], [734, 289], [789, 156]],
    lines: [
      [678, 156, 523, 256],
      [678, 156, 789, 156],
      [678, 156, 734, 289],
    ],
  },
];

// Find which constellation (if any) a given star position activates.
function constellationForStar(x: number, y: number): number | null {
  for (const c of CONSTELLATIONS) {
    for (const [tx, ty] of c.triggerStars) {
      const dx = tx - x;
      const dy = ty - y;
      if (dx * dx + dy * dy <= 40 * 40) return c.id;
    }
  }
  return null;
}

// ---------- Keyframes ----------

const KEYFRAMES = `
@keyframes nightTwinkle {
  0%, 100% { opacity: var(--star-base-opacity); }
  50% { opacity: calc(var(--star-base-opacity) * 2.2); }
}
@keyframes nightTwinkleSlow {
  0%, 100% { opacity: var(--star-base-opacity); filter: var(--star-glow); }
  40% { opacity: calc(var(--star-base-opacity) * 1.7); filter: var(--star-glow-bright); }
}
@keyframes nightShoot {
  0% { transform: translateX(-80px) translateY(-80px) rotate(-35deg); opacity: 0; width: 0; }
  8% { opacity: 0.7; width: 60px; }
  25% { opacity: 0; width: 0; }
  100% { transform: translateX(120vw) translateY(80vh) rotate(-35deg); opacity: 0; }
}
@keyframes milkyWayDrift {
  0%, 100% { transform: translate(0px, 0px); opacity: 0.045; }
  30% { transform: translate(6px, -4px); opacity: 0.055; }
  60% { transform: translate(-5px, 8px); opacity: 0.038; }
}
/* Signature: faint connecting lines breathe very slowly. */
@keyframes sigLineBreathe {
  0%, 100% { opacity: 0.05; }
  50%      { opacity: 0.10; }
}
/* "Make a wish": the whole constellation softly connects + pulses brighter,
   then settles. Long, gentle, calm — runs once per wish via a key bump. */
@keyframes wishLines {
  0%   { opacity: 0.06; }
  18%  { opacity: 0.34; }
  50%  { opacity: 0.30; }
  100% { opacity: 0.06; }
}
@keyframes wishAnchor {
  0%   { opacity: var(--star-base-opacity); filter: none; transform: scale(1); }
  22%  { opacity: 1; filter: drop-shadow(0 0 6px rgba(240,238,233,0.9)); transform: scale(1.5); }
  55%  { opacity: 0.95; filter: drop-shadow(0 0 4px rgba(240,238,233,0.7)); transform: scale(1.25); }
  100% { opacity: var(--star-base-opacity); filter: none; transform: scale(1); }
}
`;

// ---------- Easter egg key ----------

const EASTER_EGG_KEY = "vance:easter-egg-v-found";

// ---------- Component ----------

export function NightPersonality(): ReactElement {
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

  // Single rare shooting star (easter egg). One key bump per streak.
  const [shootKey, setShootKey] = useState(0);
  const [shootRunning, setShootRunning] = useState(false);
  const shootEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runningRef = useRef(false);

  // "Make a wish" beat — a long-interval quiet moment where one constellation
  // softly connects + its anchor star brightens, then settles. Which pattern
  // wishes is chosen inside the scheduler callback (never during render).
  const [wishKey, setWishKey] = useState(0);
  const [wishId, setWishId] = useState<number | null>(null);
  const wishEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mark easter egg when Vance V is revealed. setState is deferred to a rAF so
  // it never runs synchronously inside the effect body.
  useEffect(() => {
    if (hoveredConstellation !== 0 || easterEggFound) return;
    const raf = requestAnimationFrame(() => {
      try {
        window.localStorage.setItem(EASTER_EGG_KEY, "1");
        setEasterEggFound(true);
      } catch {
        // ignore storage failures
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [hoveredConstellation, easterEggFound]);

  // Fire a single shooting star (guards against overlapping streaks).
  const fireStar = (): void => {
    if (runningRef.current) return;
    runningRef.current = true;
    setShootKey((k) => k + 1);
    setShootRunning(true);
    shootEndTimer.current = setTimeout(() => {
      runningRef.current = false;
      setShootRunning(false);
    }, 4000);
  };

  // Rare auto shooting star (~90-150s) + spacebar on demand. Easter egg.
  useEffect(() => {
    if (reduceMotion) return;

    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    const schedule = (): void => {
      const delay = (90 + Math.random() * 60) * 1000; // 90-150s
      const t = setTimeout(() => {
        if (cancelled) return;
        fireStar();
        schedule();
      }, delay);
      timers.push(t);
    };
    schedule();

    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== "Space" && e.key !== " ") return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      // Don't hijack space while typing or focused on a control.
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "BUTTON" ||
        el?.isContentEditable
      ) {
        return;
      }
      fireStar();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      if (shootEndTimer.current) clearTimeout(shootEndTimer.current);
      window.removeEventListener("keydown", onKey);
    };
  }, [reduceMotion]);

  // "Make a wish" scheduler — long, calm, recurring. setTimeout loop (no
  // interval), interval chosen with Math.random INSIDE the callback, cleared on
  // unmount, off under reduced motion. Mirrors the comet scheduler in spirit
  // but slower and quieter.
  useEffect(() => {
    if (reduceMotion) return;

    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    const tick = (): void => {
      if (cancelled) return;
      // Pick which constellation wishes, this pass only.
      const id = Math.floor(Math.random() * SIGNATURE_CONSTELLATIONS.length);
      setWishId(id);
      setWishKey((k) => k + 1);
      // Let the wish animation (~7s) finish, then settle.
      wishEndTimer.current = setTimeout(() => {
        if (cancelled) return;
        setWishId(null);
      }, 7200);
      // Schedule the next wish on a long random interval (~75-135s).
      const next = (75 + Math.random() * 60) * 1000;
      const nt = setTimeout(tick, next);
      timers.push(nt);
    };

    // First wish drifts in unhurried (~35-65s).
    const first = setTimeout(tick, (35 + Math.random() * 30) * 1000);
    timers.push(first);

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      if (wishEndTimer.current) clearTimeout(wishEndTimer.current);
    };
  }, [reduceMotion]);

  // Hover handlers with debounced clear so jumping between stars doesn't flicker.
  const onStarEnter = (constellationId: number): void => {
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    setHoveredConstellation(constellationId);
  };

  const onStarLeave = (): void => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    clearTimerRef.current = setTimeout(() => {
      setHoveredConstellation(null);
      clearTimerRef.current = null;
    }, 200);
  };

  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);

  // Build a flat star render list with metadata.
  type RenderableStar = {
    x: number;
    y: number;
    r: number;
    opacity: number;
    twinkleIndex: number | null;     // index into TWINKLE_DURATIONS, or null
    largeTwinkleIndex: number | null; // index into TWINKLE_LARGE_DURATIONS, or null
    isHero: boolean;
    constellationId: number | null;
  };

  const stars: RenderableStar[] = [];

  // Stars in the top ~120px band get a slight opacity lift so they read
  // through the chrome bar at higher z-index (tasteful, not overbright).
  const topBandBoost = (y: number): number => (y <= 120 ? 1.35 : 1.0);

  for (const [x, y, o] of SMALL_STARS) {
    stars.push({
      x, y, r: 0.6, opacity: Math.min(o * topBandBoost(y), 0.72),
      twinkleIndex: null, largeTwinkleIndex: null, isHero: false,
      constellationId: constellationForStar(x, y),
    });
  }

  MEDIUM_STARS.forEach(([x, y, o], idx) => {
    const twinkleSlot = TWINKLE_MEDIUM_INDEXES.indexOf(idx);
    stars.push({
      x, y, r: 1.0, opacity: Math.min(o * topBandBoost(y), 0.80),
      twinkleIndex: twinkleSlot >= 0 ? twinkleSlot : null,
      largeTwinkleIndex: null, isHero: false,
      constellationId: constellationForStar(x, y),
    });
  });

  LARGE_STARS.forEach(([x, y, o], idx) => {
    const largeTwinkleSlot = TWINKLE_LARGE_INDEXES.indexOf(idx);
    const isHero = HERO_STAR_INDEXES.includes(idx);
    stars.push({
      x, y,
      r: isHero ? 1.8 : 1.4,
      opacity: Math.min(o * topBandBoost(y), isHero ? 0.95 : 0.88),
      twinkleIndex: null,
      largeTwinkleIndex: largeTwinkleSlot >= 0 ? largeTwinkleSlot : null,
      isHero,
      constellationId: constellationForStar(x, y),
    });
  });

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

      {/* Star field + constellations SVG */}
      <svg
        width="100vw"
        height="100vh"
        viewBox="0 0 1440 720"
        preserveAspectRatio="xMidYMid slice"
        style={{
          position: "absolute",
          inset: 0,
          width: "100vw",
          height: "100vh",
          pointerEvents: "none",
        }}
      >
        <defs>
          {/* Hero-star soft radial glow filters */}
          <filter id="hero-glow-0" x="-120%" y="-120%" width="340%" height="340%">
            <feGaussianBlur stdDeviation="2.8" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="hero-glow-1" x="-120%" y="-120%" width="340%" height="340%">
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="hero-glow-2" x="-120%" y="-120%" width="340%" height="340%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          {/* Milky Way band gradient */}
          <linearGradient id="milky-way-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%"   stopColor="rgba(210,220,255,0)" />
            <stop offset="20%"  stopColor="rgba(210,220,255,0.18)" />
            <stop offset="50%"  stopColor="rgba(230,235,255,0.22)" />
            <stop offset="80%"  stopColor="rgba(210,220,255,0.14)" />
            <stop offset="100%" stopColor="rgba(210,220,255,0)" />
          </linearGradient>
          <filter id="milky-blur" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="18" />
          </filter>
        </defs>

        {/* Milky Way — soft drifting diagonal band */}
        {!reduceMotion && (
          <ellipse
            cx="720"
            cy="300"
            rx="620"
            ry="85"
            fill="url(#milky-way-grad)"
            filter="url(#milky-blur)"
            transform="rotate(-18, 720, 300)"
            style={{
              animation: "milkyWayDrift 90s ease-in-out infinite",
              pointerEvents: "none",
            }}
          />
        )}
        {reduceMotion && (
          <ellipse
            cx="720"
            cy="300"
            rx="620"
            ry="85"
            fill="url(#milky-way-grad)"
            filter="url(#milky-blur)"
            transform="rotate(-18, 720, 300)"
            opacity={0.045}
            style={{ pointerEvents: "none" }}
          />
        )}

        {/* Signature constellations — always faintly drawn; one "wishes" on a
            long interval (lines connect + anchor brightens, then settles). */}
        {SIGNATURE_CONSTELLATIONS.map((sc) => {
          const wishing = !reduceMotion && wishId === sc.id;
          const lineStyle: CSSProperties = wishing
            ? { animation: `wishLines 7s ease-in-out both` }
            : reduceMotion
              ? { opacity: 0.06 }
              : { animation: `sigLineBreathe ${18 + sc.id * 4}s ease-in-out infinite` };

          // Anchor star brightens during a wish; otherwise rests softly.
          const anchorStyle: CSSProperties = wishing
            ? {
                ["--star-base-opacity" as string]: 0.6,
                animation: `wishAnchor 7s ease-in-out both`,
                transformBox: "fill-box",
                transformOrigin: "center",
              }
            : { opacity: 0.55 };

          return (
            <g key={`sig-${sc.id}-${wishing ? wishKey : "rest"}`} pointerEvents="none">
              {sc.lines.map(([x1, y1, x2, y2], i) => (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="rgba(220,228,255,0.85)"
                  strokeWidth={0.6}
                  strokeLinecap="round"
                  style={lineStyle}
                />
              ))}
              {/* faint vertex dots so the pattern reads even at rest */}
              {sc.points.map(([px, py], i) => (
                <circle
                  key={`p-${i}`}
                  cx={px}
                  cy={py}
                  r={1.1}
                  fill="#EAF0FF"
                  opacity={wishing ? 0.55 : 0.32}
                  style={
                    wishing
                      ? { transition: "opacity 600ms ease-in" }
                      : { transition: "opacity 900ms ease-out" }
                  }
                />
              ))}
              {/* anchor star */}
              <circle
                cx={sc.anchor[0]}
                cy={sc.anchor[1]}
                r={1.7}
                fill="#F4F2EC"
                style={anchorStyle}
              />
            </g>
          );
        })}

        {/* Constellation lines */}
        {CONSTELLATIONS.map((c) => {
          const active = hoveredConstellation === c.id;
          return (
            <g
              key={`constellation-${c.id}`}
              id={`constellation-${c.id}`}
              style={{
                opacity: active ? 1 : 0,
                transition: active
                  ? "opacity 400ms ease-in"
                  : "opacity 600ms ease-out",
              }}
            >
              {c.lines.map(([x1, y1, x2, y2], i) => (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="rgba(240,238,233,0.12)"
                  strokeWidth={0.5}
                />
              ))}
              <text
                x={c.labelPos[0]}
                y={c.labelPos[1]}
                style={{
                  fontFamily: "'Geist Mono', monospace",
                  fontSize: 10,
                  fill: "rgba(240,238,233,0.6)",
                }}
                textAnchor="middle"
              >
                {c.id === 0 && easterEggFound ? "You found it." : c.label}
              </text>
            </g>
          );
        })}

        {/* Stars */}
        {stars.map((s, i) => {
          const interactive = s.constellationId !== null;
          const twinkling = !reduceMotion && s.twinkleIndex !== null;
          const largeTwinkling = !reduceMotion && s.largeTwinkleIndex !== null;
          const animationDuration =
            twinkling && s.twinkleIndex !== null
              ? `${TWINKLE_DURATIONS[s.twinkleIndex]}s`
              : undefined;
          const largeDuration =
            largeTwinkling && s.largeTwinkleIndex !== null
              ? `${TWINKLE_LARGE_DURATIONS[s.largeTwinkleIndex]}s`
              : undefined;

          const groupStyle: CSSProperties = {
            pointerEvents: interactive ? "auto" : "none",
            cursor: interactive ? "pointer" : "default",
          };

          // Hero stars use a separate slow-twinkle with glow CSS vars;
          // large twinkling stars use the slow keyframe too.
          const circleStyle: CSSProperties = (() => {
            if (s.isHero) {
              return {
                ["--star-base-opacity" as string]: s.opacity,
                ["--star-glow" as string]: "drop-shadow(0 0 3px rgba(240,238,233,0.55))",
                ["--star-glow-bright" as string]: "drop-shadow(0 0 6px rgba(240,238,233,0.85))",
                animation: !reduceMotion
                  ? `nightTwinkleSlow ${TWINKLE_LARGE_DURATIONS[0]}s ease-in-out infinite`
                  : undefined,
                animationDelay: `${i * 0.4}s`,
              };
            }
            if (largeTwinkling && largeDuration) {
              return {
                ["--star-base-opacity" as string]: s.opacity,
                ["--star-glow" as string]: "drop-shadow(0 0 2px rgba(240,238,233,0.35))",
                ["--star-glow-bright" as string]: "drop-shadow(0 0 4px rgba(240,238,233,0.65))",
                animation: `nightTwinkleSlow ${largeDuration} ease-in-out infinite`,
                animationDelay: `${(s.largeTwinkleIndex ?? 0) * 0.6}s`,
              };
            }
            if (twinkling && animationDuration) {
              return {
                ["--star-base-opacity" as string]: s.opacity,
                animation: `nightTwinkle ${animationDuration} ease-in-out infinite`,
                animationDelay: `${(s.twinkleIndex ?? 0) * 0.2}s`,
              };
            }
            return {};
          })();

          // Hero stars get a glow filter; large twinkling stars get a softer one.
          const heroFilterIdx = s.isHero ? HERO_STAR_INDEXES.indexOf(
            LARGE_STARS.findIndex(([lx, ly]) => lx === s.x && ly === s.y)
          ) : -1;
          const filterAttr = s.isHero && heroFilterIdx >= 0
            ? `url(#hero-glow-${heroFilterIdx})`
            : undefined;

          return (
            <g
              key={`star-${i}`}
              data-constellation={interactive ? s.constellationId : undefined}
              style={groupStyle}
              onMouseEnter={
                interactive
                  ? () => onStarEnter(s.constellationId as number)
                  : undefined
              }
              onMouseLeave={interactive ? onStarLeave : undefined}
            >
              <circle
                cx={s.x}
                cy={s.y}
                r={s.r}
                fill="#F0EEE9"
                opacity={s.opacity}
                filter={filterAttr}
                style={circleStyle}
              />
            </g>
          );
        })}
      </svg>

      {/* Shooting star (easter egg) — single, rare, or on spacebar */}
      {!reduceMotion && (
        <div
          key={`shoot-${shootKey}`}
          style={{
            position: "absolute",
            top: "16%",
            left: "22%",
            height: 1,
            width: 0,
            background:
              "linear-gradient(to right, transparent, rgba(240,238,233,0.7), transparent)",
            opacity: 0,
            pointerEvents: "none",
            animation: shootRunning ? "nightShoot 4s linear forwards" : "none",
          }}
        />
      )}

    </div>
  );
}
