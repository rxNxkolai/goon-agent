/**
 * SceneProps — the seam that makes worlds interchangeable (spec section 6).
 *
 * The shell passes identical props to every world. SVG worlds in Phase 1
 * ignore registerTicker; Phase 2 canvas/Pixi worlds use it.
 */

import type { FC } from "react";
import type { TheaterModel } from "../model/types";

export type WorldId = "constellation" | "atelier" | "pixel" | "mission";
export type WorldStatus = "live" | "soon";

export interface WorldDef {
  id: WorldId;
  label: string;
  status: WorldStatus;
}

export interface LegendEntry {
  swatch: string; // a CSS color / token expression
  label: string;
}

export interface WorldMeta {
  id: WorldId;
  label: string;
  status: WorldStatus;
  /** which token-derived accents the world uses, for the legend */
  legend: LegendEntry[];
}

export interface SceneProps {
  // Data (already normalized; never raw hooks)
  model: TheaterModel;

  // Viewport
  width: number; // px, measured by ResizeObserver on the stage
  height: number; // px

  // Render budget (set by the activity governor)
  paused: boolean;
  fps: number;
  reduceMotion: boolean;

  // Theme
  theme: string; // active data-theme value

  // Interaction callbacks (read-only drill-in; shell owns the panel)
  onSelectAgent: (agentId: string) => void;
  onSelectActivity: (activityId: string) => void;
  selectedAgentId: string | null;

  // Imperative escape hatch (optional, for Pixi/canvas worlds in Phase 2).
  registerTicker?: (tick: (dtMs: number) => void) => () => void;
}

export type WorldComponent = FC<SceneProps> & { meta: WorldMeta };

export const WORLDS: WorldDef[] = [
  { id: "constellation", label: "Constellation", status: "live" },
  { id: "atelier", label: "Atelier", status: "live" },
  { id: "pixel", label: "Pixel Office", status: "soon" },
  { id: "mission", label: "Mission Control", status: "soon" },
];
