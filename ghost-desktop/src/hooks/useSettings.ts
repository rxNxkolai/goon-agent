/**
 * useSettings — Centralized settings state for Vance.
 *
 * Manages provider, model, profile, accessibility, language/region,
 * and appearance settings. Currently client-side with structure
 * ready for backend persistence.
 */
import { useState, useCallback, useEffect, useRef } from "react";
import { STORAGE_KEYS, storageGet, storageSet } from "../lib/storage";

// ── Provider / Model / Profile ──────────────────────────────────────────────

export type Provider = "openai" | "anthropic";
export type ModelId = string;

export type ModelOption = {
  id: ModelId;
  name: string;
  provider: Provider;
  description: string;
  tier: "fast" | "balanced" | "powerful";
};

export type Profile = "fast" | "balanced" | "powerful";

export const PROVIDERS: { id: Provider; name: string; description: string }[] = [
  { id: "openai", name: "OpenAI", description: "GPT-4o and GPT-4o mini" },
  { id: "anthropic", name: "Anthropic", description: "Claude 4 Sonnet and Opus" },
];

export const MODELS: ModelOption[] = [
  // OpenAI
  { id: "gpt-4o-mini", name: "GPT-4o Mini", provider: "openai", description: "Fast, cost-efficient", tier: "fast" },
  { id: "gpt-4o", name: "GPT-4o", provider: "openai", description: "Balanced quality and speed", tier: "balanced" },
  { id: "o3", name: "o3", provider: "openai", description: "Strong step-by-step reasoning", tier: "powerful" },
  // Anthropic
  { id: "claude-haiku-4-5", name: "Claude 4.5 Haiku", provider: "anthropic", description: "Fast, cost-efficient", tier: "fast" },
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", provider: "anthropic", description: "Best balance of quality and speed", tier: "balanced" },
  { id: "claude-opus-4-6", name: "Claude Opus 4.6", provider: "anthropic", description: "Deepest reasoning for hard work", tier: "powerful" },
];

// ── Accessibility ───────────────────────────────────────────────────────────

export type FontScale = "default" | "large" | "x-large";
export type ContrastMode = "default" | "high";

export type AccessibilitySettings = {
  fontScale: FontScale;
  reducedMotion: boolean;
  highContrast: ContrastMode;
  largerTargets: boolean;
};

// ── Language / Region ───────────────────────────────────────────────────────

export type Language = "en" | "es" | "fr" | "de" | "ja" | "ko" | "zh" | "pt";
export type DateFormat = "MM/DD/YYYY" | "DD/MM/YYYY" | "YYYY-MM-DD";
export type TimeFormat = "12h" | "24h";

export type RegionSettings = {
  language: Language;
  timezone: string;
  dateFormat: DateFormat;
  timeFormat: TimeFormat;
};

// ── Full settings shape ─────────────────────────────────────────────────────

export type AutonomyMode = "ASK_ALWAYS" | "AUTO_SAFE" | "AUTO_MEDIUM" | "POWER";

export type GhostSettings = {
  // Model
  provider: Provider;
  model: ModelId;
  profile: Profile;
  // Execution
  visibleBrowser: boolean;
  desktopControl: boolean;
  taskTimeout: string;
  autonomyMode: AutonomyMode;
  // Safety
  highRiskApproval: boolean;
  screenshotCapture: boolean;
  smartRecovery: boolean;
  // Voice
  voiceEnabled: boolean;
  // Appearance
  theme: "dark" | "light" | "system";
  visualEffects: "standard" | "enhanced";
  // Accessibility
  accessibility: AccessibilitySettings;
  // Region
  region: RegionSettings;
  // Preset (one-click assistant persona)
  activePresetId: string;
  // Tone — driven by preset, editable per-user
  tone: "concise" | "balanced" | "detailed";
  // Assistant-facing name ("Vance", "Atlas", etc.)
  assistantName: string;
  // Developer Mode — when true, raw JSON / tool payloads / debug surfaces are visible.
  // When false (default for testers), these are summarised or hidden.
  developerMode: boolean;
  // Command Center — opt-in visual agent board.
  commandCenterEnabled: boolean;
};

const DEFAULT_SETTINGS: GhostSettings = {
  provider: "openai",
  model: "gpt-4o-mini",
  profile: "balanced",
  visibleBrowser: true,
  desktopControl: true,
  taskTimeout: "180",
  autonomyMode: "AUTO_MEDIUM",
  highRiskApproval: true,
  screenshotCapture: true,
  smartRecovery: true,
  voiceEnabled: false,
  theme: "dark",
  visualEffects: "enhanced",
  accessibility: {
    fontScale: "default",
    reducedMotion: false,
    highContrast: "default",
    largerTargets: false,
  },
  region: {
    language: "en",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    dateFormat: "MM/DD/YYYY",
    timeFormat: "12h",
  },
  activePresetId: "executive",
  tone: "balanced",
  assistantName: "",
  developerMode: false,
  commandCenterEnabled: true,
};

/**
 * Deep-merge a partial (possibly legacy / pre-Wave-2) stored settings object
 * with DEFAULT_SETTINGS so new fields are never undefined at the call site.
 * Nested `accessibility` and `region` are merged explicitly because a flat
 * spread would leave them undefined for users with ancient stored state.
 */
function hydrateSettings(stored: Partial<GhostSettings> | null | undefined): GhostSettings {
  const s = stored ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    accessibility: { ...DEFAULT_SETTINGS.accessibility, ...(s.accessibility ?? {}) },
    region:        { ...DEFAULT_SETTINGS.region,        ...(s.region        ?? {}) },
  };
}

export function useSettings() {
  const [settings, setSettings] = useState<GhostSettings>(() => {
    const loaded = storageGet<Partial<GhostSettings> | null>(STORAGE_KEYS.settings, null);
    return hydrateSettings(loaded);
  });

  // Debounced persistence — write at most once per 300ms
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      storageSet(STORAGE_KEYS.settings, settings);
    }, 300);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [settings]);

  const update = useCallback(<K extends keyof GhostSettings>(key: K, value: GhostSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  }, []);

  const updateAccessibility = useCallback(<K extends keyof AccessibilitySettings>(key: K, value: AccessibilitySettings[K]) => {
    setSettings((prev) => ({
      ...prev,
      accessibility: { ...prev.accessibility, [key]: value },
    }));
  }, []);

  const updateRegion = useCallback(<K extends keyof RegionSettings>(key: K, value: RegionSettings[K]) => {
    setSettings((prev) => ({
      ...prev,
      region: { ...prev.region, [key]: value },
    }));
  }, []);

  // Select profile → auto-pick best model for current provider
  const selectProfile = useCallback((profile: Profile) => {
    setSettings((prev) => {
      const best = MODELS.find((m) => m.provider === prev.provider && m.tier === profile);
      return {
        ...prev,
        profile,
        model: best?.id ?? prev.model,
      };
    });
  }, []);

  // Select provider → auto-pick model matching current profile
  const selectProvider = useCallback((provider: Provider) => {
    setSettings((prev) => {
      const best = MODELS.find((m) => m.provider === provider && m.tier === prev.profile);
      return {
        ...prev,
        provider,
        model: best?.id ?? MODELS.find((m) => m.provider === provider)?.id ?? prev.model,
      };
    });
  }, []);

  const selectModel = useCallback((modelId: ModelId) => {
    const model = MODELS.find((m) => m.id === modelId);
    if (!model) return;
    setSettings((prev) => ({
      ...prev,
      model: modelId,
      provider: model.provider,
      profile: model.tier,
    }));
  }, []);

  const activeModel = MODELS.find((m) => m.id === settings.model);

  // Apply a preset by id: updates autonomy + tone + activePresetId in one shot.
  // Preset lookup is deferred to avoid a circular import (presets.ts references AutonomyMode).
  const applyPreset = useCallback(
    (presetId: string, preset?: { autonomy: AutonomyMode; tone: "concise" | "balanced" | "detailed" }) => {
      setSettings((prev) => ({
        ...prev,
        activePresetId: presetId,
        autonomyMode: preset?.autonomy ?? prev.autonomyMode,
        tone: preset?.tone ?? prev.tone,
      }));
    },
    [],
  );

  return {
    settings,
    update,
    updateAccessibility,
    updateRegion,
    selectProfile,
    selectProvider,
    selectModel,
    applyPreset,
    activeModel,
  };
}

export type SettingsHook = ReturnType<typeof useSettings>;
