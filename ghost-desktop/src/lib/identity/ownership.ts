/**
 * Ownership + discovery ledger for the Collection.
 *
 * "Owned" means the user has the collectible (a wardrobe item or a personality)
 * unlocked for use. "Discovered" means the user has seen it exist (revealed
 * hidden eggs, encountered seasonal items). Both are persisted to localStorage
 * under stable keys and stay pure where the logic allows (the id helpers below
 * have no side effects and are unit-tested directly).
 *
 * A "collectible id" is either a wardrobe item id (see wardrobe.ts ITEMS) or a
 * personality id (see personalities.ts PERSONALITIES). Anything else is unknown
 * and silently dropped, which keeps imported Vance Cards forward-compatible.
 */
import { ITEMS } from "./wardrobe";
import { PERSONALITIES } from "./personalities";
import { COLLECTION_EXTRAS } from "./collectionExtras";

const OWNED_KEY = "vance:owned";
const DISCOVERED_KEY = "vance:discovered";

// Every catalog id, computed once. Wardrobe items + personalities + the
// collection-only egg/seasonal extras.
const KNOWN = new Set<string>([
  ...ITEMS.map((i) => i.id),
  ...PERSONALITIES.map((p) => p.id),
  ...COLLECTION_EXTRAS.map((e) => e.id),
]);

/** The full set of valid collectible ids (wardrobe items + personalities). */
export function knownCollectibleIds(): ReadonlySet<string> {
  return KNOWN;
}

/** True when the id names a real wardrobe item or personality. */
export function isKnownCollectible(id: string): boolean {
  return KNOWN.has(id);
}

/** Keep only known ids, preserving order and removing duplicates. */
export function dropUnknownIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (KNOWN.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export interface OwnershipStore {
  getOwned(): string[];
  getDiscovered(): string[];
  isOwned(id: string): boolean;
  isDiscovered(id: string): boolean;
  // Returns the ids that were newly added (known + not already present).
  markOwned(ids: string[]): string[];
  markDiscovered(ids: string[]): string[];
  subscribe(fn: () => void): () => void;
}

function safeReadList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return dropUnknownIds(parsed.filter((x): x is string => typeof x === "string"));
  } catch {
    return [];
  }
}

function safeWriteList(key: string, list: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* ignore quota / unavailable */
  }
}

export class LocalOwnershipStore implements OwnershipStore {
  private owned: string[];
  private discovered: string[];
  private listeners = new Set<() => void>();

  constructor() {
    this.owned = safeReadList(OWNED_KEY);
    this.discovered = safeReadList(DISCOVERED_KEY);
  }

  getOwned(): string[] {
    return [...this.owned];
  }

  getDiscovered(): string[] {
    return [...this.discovered];
  }

  isOwned(id: string): boolean {
    return this.owned.includes(id);
  }

  isDiscovered(id: string): boolean {
    return this.discovered.includes(id);
  }

  markOwned(ids: string[]): string[] {
    const added = this.add(this.owned, ids);
    if (added.length) {
      safeWriteList(OWNED_KEY, this.owned);
      // Owning something implies discovering it too.
      this.markDiscovered(added);
      this.notify();
    }
    return added;
  }

  markDiscovered(ids: string[]): string[] {
    const added = this.add(this.discovered, ids);
    if (added.length) {
      safeWriteList(DISCOVERED_KEY, this.discovered);
      this.notify();
    }
    return added;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Append known, not-yet-present ids to the target list (mutates it). Returns
  // the ids that were actually added.
  private add(target: string[], ids: string[]): string[] {
    const present = new Set(target);
    const added: string[] = [];
    for (const id of ids) {
      if (KNOWN.has(id) && !present.has(id)) {
        present.add(id);
        target.push(id);
        added.push(id);
      }
    }
    return added;
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }
}

// Singleton used by the app (tests construct their own instances).
export const ownershipStore: OwnershipStore = new LocalOwnershipStore();
