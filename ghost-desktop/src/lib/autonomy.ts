/**
 * autonomy.ts — single source of truth for the UI-mode → autonomy mapping.
 *
 * The Simple / Dev / Your-Own mode toggle is no longer cosmetic: picking a mode
 * sets the *real* autonomy_mode that useChat sends to /chat, which the backend
 * risk_engine consumes (app/services/risk_engine.py).
 *
 * The four values below are the ONLY values risk_engine accepts
 * (risk_engine.AutonomyMode + auto_proceeds): ASK_ALWAYS, AUTO_SAFE,
 * AUTO_MEDIUM, POWER. We never invent a value the engine doesn't understand.
 *
 *   simple   → ASK_ALWAYS   pause before every action (calm, fully gated)
 *   dev      → AUTO_MEDIUM  run safe + medium steps; high-risk still asks
 *   your_own → POWER        most autonomous; high-risk + payments STILL gated
 *                           (POWER never downgrades high/blocked — spec invariant)
 *
 * Note: the mapping is deliberately conservative. risk_engine's auto_proceeds()
 * guarantees high-risk and blocked actions always pause/block regardless of mode,
 * so "Your Own" is looser, never unsafe.
 */

import type { VanceUiMode } from "../hooks/useVanceMode";
import { STORAGE_KEYS, storageGet, storageSet } from "./storage";

// Mirrors risk_engine.AutonomyMode exactly. Do not add values the engine rejects.
export type AutonomyMode = "ASK_ALWAYS" | "AUTO_SAFE" | "AUTO_MEDIUM" | "POWER";

const MODE_TO_AUTONOMY: Record<VanceUiMode, AutonomyMode> = {
  simple: "ASK_ALWAYS",
  dev: "AUTO_MEDIUM",
  your_own: "POWER",
};

/** Map a UI mode to the real autonomy_mode the backend understands. */
export function autonomyForMode(mode: VanceUiMode): AutonomyMode {
  return MODE_TO_AUTONOMY[mode] ?? "ASK_ALWAYS";
}

/** Plain-language label for an autonomy value (no jargon in the UI). */
export function autonomyLabel(a: AutonomyMode): string {
  switch (a) {
    case "ASK_ALWAYS": return "Asks before every action";
    case "AUTO_SAFE":  return "Runs safe steps; asks before risk";
    case "AUTO_MEDIUM":return "Runs most work; pauses for high-risk";
    case "POWER":      return "Most autonomous; high-risk still asks";
  }
}

// Event other settings consumers can listen for to re-read autonomyMode after
// the mode toggle writes it. (useSettings hydrates from storage on mount.)
export const AUTONOMY_CHANGED_EVENT = "vance:autonomy-changed";

/**
 * Persist the autonomy_mode derived from a UI mode into the shared settings
 * store (STORAGE_KEYS.settings) so it survives reload and reaches /chat.
 *
 * This writes the SAME key useSettings reads, then fires AUTONOMY_CHANGED_EVENT
 * so any live useSettings instance can refresh. Returns the value written.
 */
export function applyAutonomyForMode(mode: VanceUiMode): AutonomyMode {
  const autonomy = autonomyForMode(mode);
  try {
    const current = storageGet<Record<string, unknown> | null>(STORAGE_KEYS.settings, null) ?? {};
    if (current.autonomyMode !== autonomy) {
      storageSet(STORAGE_KEYS.settings, { ...current, autonomyMode: autonomy });
      window.dispatchEvent(new CustomEvent(AUTONOMY_CHANGED_EVENT, { detail: { autonomyMode: autonomy } }));
    }
  } catch { /* storage unavailable — mode toggle still updates UI density */ }
  return autonomy;
}

/** Read the currently persisted autonomy_mode (falls back to ASK_ALWAYS). */
export function readAutonomyMode(): AutonomyMode {
  try {
    const current = storageGet<Record<string, unknown> | null>(STORAGE_KEYS.settings, null);
    const v = current?.autonomyMode;
    if (v === "ASK_ALWAYS" || v === "AUTO_SAFE" || v === "AUTO_MEDIUM" || v === "POWER") return v;
  } catch { /* noop */ }
  return "ASK_ALWAYS";
}
