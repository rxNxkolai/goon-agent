/**
 * useAnimationFrame — a throttled requestAnimationFrame loop shared by every
 * SVG world. Honors the render budget: when `paused` the loop is detached
 * entirely (the strongest CPU guarantee short of unmount); `fps` caps the
 * callback rate so an idle stage breathes at 6fps instead of 60.
 *
 * The callback receives elapsed ms since the previous invocation.
 */

import { useEffect, useRef } from "react";

export interface FrameOptions {
  fps: number;
  paused: boolean;
}

export function useAnimationFrame(callback: (dtMs: number) => void, opts: FrameOptions): void {
  const cbRef = useRef(callback);
  // Keep the latest callback without re-subscribing the rAF loop. Assigning the
  // ref in an effect (not during render) satisfies the react-hooks purity rule.
  useEffect(() => {
    cbRef.current = callback;
  }, [callback]);

  const { fps, paused } = opts;

  useEffect(() => {
    if (paused || fps <= 0) return;

    const minFrameMs = 1000 / fps;
    let rafId = 0;
    let last = performance.now();
    let acc = 0;

    const loop = (t: number) => {
      rafId = requestAnimationFrame(loop);
      const dt = t - last;
      last = t;
      acc += dt;
      if (acc >= minFrameMs) {
        cbRef.current(acc);
        acc = 0;
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [fps, paused]);
}
