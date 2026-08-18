import type { ReactNode } from "react";
import type { BooPose, BooPhase } from "../BooScene";

/**
 * Per-theme Boo content — the "Wear + Play + Ground" model. NO screen
 * coordinates here (the dock owns placement); slots are authored in BooScene's
 * Boo-space (body 0,0..56,68) and composited into the one SVG:
 *   - worn   : <g> on the body, painted IN FRONT of body+face (shades, trunks,
 *              hat, goggles). Child of the body group → tracks his motion.
 *   - held   : <g> the play prop, also front (beach ball, telescope, book).
 *   - ground : <g> under his feet, static behind the body (sand, grass, rug).
 *   - gagFx  : world-space idle/gag FX (scene only), by phase.
 *   - reactionFx: world-space FX while phase === "reacting".
 *   - reactionClass: animation class on the body group on "reacting".
 *   - hoverClass: animation class applied to an inner wrapper while the pointer
 *                 hovers Boo (idle only). The signature, on-character "hello"
 *                 move — short, eased, GPU-only (transform/opacity). Composes ON
 *                 TOP of the idle bob (separate inner <g>), so it never fights
 *                 the float. Suppressed under reduced-motion.
 *   - hoverStyles: extra @keyframes/classes for the hover move (injected once),
 *                 theme-prefixed. Kept separate from `styles` only for clarity;
 *                 both are concatenated into the same <style> block by BooDock.
 *   - styles : extra @keyframes/classes (injected once), theme-prefixed.
 */
export interface BooThemeConfig {
  pose: BooPose;
  worn?: ReactNode;
  held?: ReactNode;
  ground?: ReactNode;
  gagFx?: (phase: BooPhase) => ReactNode;
  reactionFx?: ReactNode;
  reactionClass?: string;
  hoverClass?: string;
  hoverStyles?: string;
  styles?: string;
}
