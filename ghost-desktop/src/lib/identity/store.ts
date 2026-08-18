import type { Identity, Tone } from "./types";
import type { ThemeId } from "../themes/presets";

const KEY = "vance:identity";
const LEGACY_SETTINGS_KEY = "ghost:settings";
const LEGACY_THEME_KEY = "vance:active-theme-id";

const DEFAULT_IDENTITY: Identity = {
  schemaVersion: 1,
  name: "",
  personalityId: "vance",
  tone: "balanced",
  themeId: "vance",
  // wardrobe omitted on purpose: no loadout = "native fit" (the active theme's
  // own Boo look). Set per-slot from the Wardrobe panel.
};

type Listener = (id: Identity) => void;

export interface IdentityStore {
  get(): Identity;
  set(patch: Partial<Identity>): Identity;
  subscribe(fn: Listener): () => void;
}

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export class LocalIdentityStore implements IdentityStore {
  private current: Identity;
  private listeners = new Set<Listener>();

  constructor() {
    this.current = this.load();
  }

  private load(): Identity {
    const stored = safeParse<Partial<Identity>>(this.read(KEY));
    if (stored && stored.schemaVersion === 1) {
      return { ...DEFAULT_IDENTITY, ...stored };
    }
    // First run: migrate legacy values, then persist once.
    const legacy = safeParse<{ assistantName?: string; tone?: Tone }>(this.read(LEGACY_SETTINGS_KEY));
    const theme = this.read(LEGACY_THEME_KEY) as ThemeId | null;
    const migrated: Identity = {
      ...DEFAULT_IDENTITY,
      name: legacy?.assistantName ?? "",
      tone: legacy?.tone ?? "balanced",
      themeId: theme ?? "vance",
    };
    this.write(KEY, JSON.stringify(migrated));
    return migrated;
  }

  get(): Identity {
    return this.current;
  }

  set(patch: Partial<Identity>): Identity {
    this.current = { ...this.current, ...patch, schemaVersion: 1 };
    this.write(KEY, JSON.stringify(this.current));
    for (const fn of this.listeners) fn(this.current);
    return this.current;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private read(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  }

  private write(k: string, v: string): void {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore quota / unavailable */
    }
  }
}

// Singleton used by the app (tests construct their own instances).
export const identityStore: IdentityStore = new LocalIdentityStore();
