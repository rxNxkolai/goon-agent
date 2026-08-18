/**
 * Agent Theater — tunable constants. One place for every window/tau so the
 * decay and motion behaviour is auditable without spelunking the worlds.
 */

export const DONE_WINDOW_MS = 5 * 60_000; // a finished agent reads "done" for this long
export const FAIL_WINDOW_MS = 5 * 60_000; // a failed agent reads "failed" for this long
export const HANDOFF_WINDOW_MS = 30_000; // pair started/done within this to call it a handoff
export const HANDOFF_PULSE_MS = 2_500; // a handoff link pulses this long after it fires
export const HANDOFF_KEEP_MS = 15_000; // a handoff link is kept (then pruned) this long
export const RECENCY_TAU_MS = 90_000; // recencyScore = exp(-age / tau)
export const IDLE_MS = 20_000; // no change for this long => ambient render budget
export const ACTIVITY_CAP = 80; // merged activity feed cap (never infinite scroll)

export const FPS_ACTIVE = 30; // at least one working/waiting agent
export const FPS_AMBIENT = 6; // idle ambient breathing
export const FPS_REDUCED = 12; // prefers-reduced-motion cap
