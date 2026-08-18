/**
 * useRenderBudget — the single activity governor (spec section 7).
 *
 * Produces { paused, fps, reduceMotion } for SceneProps. Worlds never decide
 * these themselves. The strongest guarantee (no rAF at all) comes from the
 * shell unmounting <AgentTheater /> when the surface is "list".
 */

import { useEffect, useState } from "react";
import { FPS_ACTIVE, FPS_AMBIENT, FPS_REDUCED, IDLE_MS } from "./constants";
import type { TheaterModel } from "./types";

export interface RenderBudget {
  paused: boolean;
  fps: number;
  reduceMotion: boolean;
}

function readHidden(): boolean {
  if (typeof document === "undefined") return false;
  return document.visibilityState === "hidden";
}

function readReduceMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useRenderBudget(model: TheaterModel): RenderBudget {
  const [hidden, setHidden] = useState<boolean>(() => readHidden());
  const [reduceMotion, setReduceMotion] = useState<boolean>(() => readReduceMotion());

  // visibilitychange — pause when the window is hidden.
  useEffect(() => {
    const onVis = () => setHidden(readHidden());
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // prefers-reduced-motion — live media query.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduceMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Tick `now` from a timer (not Date.now() in render) so the idle/ambient
  // decision re-evaluates without an event while staying render-pure.
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);

  // 1. Window hidden => fully paused.
  if (hidden) return { paused: true, fps: 0, reduceMotion };

  // 5. Offline => paused (shell shows the banner over a frozen frame).
  if (model.connection === "offline") return { paused: true, fps: 0, reduceMotion };

  const hasLiveWork = model.counts.working > 0 || model.counts.waiting > 0;
  const idle = !hasLiveWork && now - model.lastUpdateAt > IDLE_MS;

  // 4. Reduced motion caps fps and signals worlds to drop continuous motion.
  if (reduceMotion) {
    return { paused: false, fps: idle ? FPS_AMBIENT : FPS_REDUCED, reduceMotion: true };
  }

  // 2. Idle ambient breathing.
  if (idle) return { paused: false, fps: FPS_AMBIENT, reduceMotion: false };

  // 3. Active.
  return { paused: false, fps: FPS_ACTIVE, reduceMotion: false };
}
