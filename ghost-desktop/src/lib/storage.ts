/**
 * storage.ts — Typed localStorage helpers for Ghost.
 *
 * Centralised key registry + safe get/set with JSON (de)serialisation.
 * All reads fail gracefully to defaults; all writes are silently dropped
 * if localStorage is unavailable (private-browsing edge case).
 */

// ── Key registry ─────────────────────────────────────────────────────────────

export const STORAGE_KEYS = {
  settings: "ghost:settings",
  projects: "ghost:projects",
  activeProjectId: "ghost:active_project_id",
  onboarded: "ghost_onboarded",
  chatHistory: "ghost:chat_history",
  activeChatId: "ghost:active_chat_id",
  agents: "ghost:agents:v1",
  agentActivity: "ghost:agents:activity:v1",
  agentDefault: "ghost:agents:default:v1",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

// ── Core helpers ─────────────────────────────────────────────────────────────

export function storageGet<T>(key: string, defaultValue: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return defaultValue;
    return JSON.parse(raw) as T;
  } catch {
    // Corrupted JSON or localStorage unavailable — return default silently
    return defaultValue;
  }
}

export function storageSet<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage full or unavailable — skip silently
  }
}

export function storageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // no-op
  }
}
