/**
 * Shared helpers for theme personality easter eggs.
 *
 * All hooks attach listeners to `window` (the personality overlay is
 * pointer-events:none, so window listeners never block real UI clicks) and
 * always tear down their listeners / rAF / timers on unmount. The dispatcher
 * remounts personalities on theme change, so leak-free cleanup is mandatory.
 */
import { useEffect, useRef, useState } from "react";

/** A point in viewport (clientX/clientY) coordinates. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Reports the cursor position, throttled to one update per animation frame.
 * Returns null until the first move. Disabled (returns null forever) when
 * `enabled` is false — e.g. under reduced motion.
 */
export function usePointerPosition(enabled: boolean): Point | null {
  const [pos, setPos] = useState<Point | null>(null);

  useEffect(() => {
    if (!enabled) {
      setPos(null);
      return;
    }
    let rafId: number | null = null;
    let pending: Point | null = null;

    const onMove = (e: MouseEvent): void => {
      pending = { x: e.clientX, y: e.clientY };
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (pending) setPos(pending);
      });
    };

    window.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", onMove);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [enabled]);

  return pos;
}

/**
 * Fires `onMultiClick` when the user clicks `count` times within `windowMs` at
 * roughly the same spot. Resolves the final click point. Listener lives on
 * window; cleaned up on unmount. No-op when `enabled` is false.
 */
export function useMultiClick(
  enabled: boolean,
  count: number,
  windowMs: number,
  onMultiClick: (point: Point) => void,
): void {
  const cbRef = useRef(onMultiClick);
  cbRef.current = onMultiClick;

  useEffect(() => {
    if (!enabled) return;
    let clicks = 0;
    let firstAt = 0;
    let firstPoint: Point = { x: 0, y: 0 };

    const onClick = (e: MouseEvent): void => {
      const now = Date.now();
      const here: Point = { x: e.clientX, y: e.clientY };
      const drift =
        Math.abs(here.x - firstPoint.x) + Math.abs(here.y - firstPoint.y);

      if (clicks === 0 || now - firstAt > windowMs || drift > 40) {
        clicks = 1;
        firstAt = now;
        firstPoint = here;
        return;
      }
      clicks += 1;
      if (clicks >= count) {
        clicks = 0;
        cbRef.current(here);
      }
    };

    window.addEventListener("click", onClick, { passive: true });
    return () => window.removeEventListener("click", onClick);
  }, [enabled, count, windowMs]);
}

/**
 * Generic "transient flourish" list: append an item with a unique id, and it
 * auto-removes after `ttlMs`. Used for click-triggered one-shot SVG effects
 * (V-mark, paint flecks, sprouts). All pending removal timers are cleared on
 * unmount.
 */
export function useTransientList<T>(ttlMs: number): {
  items: Array<T & { id: number }>;
  push: (item: T) => void;
} {
  const [items, setItems] = useState<Array<T & { id: number }>>([]);
  const idRef = useRef(0);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  useEffect(
    () => () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    },
    [],
  );

  const push = (item: T): void => {
    const id = idRef.current++;
    setItems((prev) => [...prev, { ...item, id }]);
    const t = setTimeout(() => {
      setItems((prev) => prev.filter((it) => it.id !== id));
    }, ttlMs);
    timersRef.current.push(t);
  };

  return { items, push };
}
