import { useEffect, useRef, useState, useCallback } from "react";
import type { ThemeId } from "../../../lib/themes/presets";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import type { BooPhase } from "./BooScene";

/**
 * useBooVisit (v2) — perch-always + rare-scene scheduler.
 *
 * Boo is an AMBIENT resident: a tiny perch is shown whenever motion is enabled.
 * Occasionally (after the user has been idle a while) the perch EXPANDS into the
 * full themed scene, holds, then collapses back to the perch. Clicking Boo plays
 * a reaction in either mode.
 *
 *   mode  : "perch" (small, ambient) | "scene" (full themed vignette)
 *   phase : entering | idle | reacting | leaving   (drives BooScene animation)
 *
 * Strict react-hooks rules: lazy localStorage init, refs synced in effects (never
 * read during render), Date.now() only inside effects, no Math.random()/setState
 * during render.
 */
export const BOO_FORCE = false;

const IDLE_BEFORE_SCENE_MS = 45_000;
const SCENE_CHANCE = 0.5;
const CHECK_EVERY_MS = 20_000;
const SCENE_STAY_MS = 9_000;
const REACTION_MS = 1_100;

export type BooMode = "perch" | "scene";

export interface BooVisit {
  mode: BooMode;
  phase: BooPhase;
  pointer: { x: number; y: number } | null;
  onBooClick: () => void;
  found: boolean;
}

export function useBooVisit(themeId: ThemeId): BooVisit {
  const reduceMotion = usePrefersReducedMotion();
  const [mode, setMode] = useState<BooMode>("perch");
  const [phase, setPhase] = useState<BooPhase>("idle");
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [found, setFound] = useState<boolean>(() => {
    try { return localStorage.getItem(`vance:boo-found:${themeId}`) !== null; } catch { return false; }
  });

  const lastActivityRef = useRef<number>(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const modeRef = useRef<BooMode>("perch");
  const phaseRef = useRef<BooPhase>("idle");
  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  // Guaranteed cleanup on unmount, independent of the scheduler effect's deps.
  useEffect(() => () => clearTimers(), []);

  // Scene scheduler — expands the perch into the full scene, then collapses.
  useEffect(() => {
    if (reduceMotion) return;

    const startScene = () => {
      setMode("scene");
      setPhase("entering");
      const t1 = setTimeout(() => {
        setPhase("idle");
        setFound(true);
        try { localStorage.setItem(`vance:boo-found:${themeId}`, "1"); } catch { /* ignore */ }
      }, 460);
      const t2 = setTimeout(() => setPhase("leaving"), SCENE_STAY_MS);
      const t3 = setTimeout(() => { setMode("perch"); setPhase("idle"); setPointer(null); }, SCENE_STAY_MS + 420);
      timers.current.push(t1, t2, t3);
    };

    if (BOO_FORCE) { startScene(); return clearTimers; }

    const iv = setInterval(() => {
      if (modeRef.current !== "perch" || phaseRef.current !== "idle") return;
      const idleFor = Date.now() - lastActivityRef.current;
      if (idleFor >= IDLE_BEFORE_SCENE_MS && Math.random() < SCENE_CHANCE) startScene();
    }, CHECK_EVERY_MS);

    return () => { clearInterval(iv); clearTimers(); };
  }, [reduceMotion, themeId]);

  // Activity + cursor tracking (for gaze).
  useEffect(() => {
    if (reduceMotion) return;
    lastActivityRef.current = Date.now();
    let raf: number | null = null; let px = 0, py = 0;
    const onMove = (e: MouseEvent) => {
      lastActivityRef.current = Date.now();
      // Gaze only matters during a full scene; don't re-render the static perch
      // on every mouse move.
      if (modeRef.current !== "scene") return;
      px = e.clientX; py = e.clientY;
      if (raf !== null) return;
      raf = requestAnimationFrame(() => { raf = null; setPointer({ x: px, y: py }); });
    };
    const onKey = () => { lastActivityRef.current = Date.now(); };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("keydown", onKey);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [reduceMotion]);

  const onBooClick = useCallback(() => {
    // Reduced motion: no reaction animation, but still let them "find" Boo.
    if (reduceMotion) {
      setFound(true);
      try { localStorage.setItem(`vance:boo-found:${themeId}`, "1"); } catch { /* ignore */ }
      return;
    }
    if (phaseRef.current !== "idle") return;
    setPhase("reacting");
    const t = setTimeout(() => setPhase("idle"), REACTION_MS);
    timers.current.push(t);
  }, [reduceMotion, themeId]);

  // Reduced motion: a calm, static perch (no scheduler, no scene).
  if (reduceMotion) return { mode: "perch", phase: "idle", pointer: null, onBooClick, found };
  return { mode, phase, pointer, onBooClick, found };
}
