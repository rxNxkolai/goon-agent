import { useCallback, useEffect, useState } from "react";
import { ownershipStore } from "../lib/identity/ownership";
import { readCollectionStats } from "../lib/identity/collectionStats";
import { evaluateMilestones, MILESTONES } from "../lib/identity/milestones";
import { getItem } from "../lib/identity/wardrobe";
import { getPersonality } from "../lib/identity/personalities";

// Human label for a collectible id (wardrobe item or personality), used in the
// "you unlocked X" note.
function labelFor(id: string): string {
  const item = getItem(id);
  if (item) return item.name;
  const p = getPersonality(id);
  if (p.id === id) return p.name;
  return id;
}

export function useCollection() {
  const [owned, setOwned] = useState<string[]>(() => ownershipStore.getOwned());
  const [discovered, setDiscovered] = useState<string[]>(() => ownershipStore.getDiscovered());
  const [unlockNote, setUnlockNote] = useState<string>("");

  // Keep local state mirrored to the store.
  useEffect(
    () =>
      ownershipStore.subscribe(() => {
        setOwned(ownershipStore.getOwned());
        setDiscovered(ownershipStore.getDiscovered());
      }),
    []
  );

  // Evaluate milestones against current stats and mark newly-earned collectibles
  // owned. Best-effort: stats come from collectionStats (see its note on which
  // signals are wired today).
  const checkMilestones = useCallback(() => {
    const stats = readCollectionStats();
    const newly = evaluateMilestones(stats, ownershipStore.getOwned());
    if (newly.length === 0) return;
    ownershipStore.markOwned(newly);
    const names = newly.map(labelFor);
    setUnlockNote(
      names.length === 1
        ? `Unlocked: ${names[0]}.`
        : `Unlocked ${names.length} new items: ${names.join(", ")}.`
    );
  }, []);

  // Run on mount and whenever the user returns to the tab (stats may have moved
  // while away).
  useEffect(() => {
    checkMilestones();
    const onVisible = () => {
      if (document.visibilityState === "visible") checkMilestones();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [checkMilestones]);

  const markDiscovered = useCallback((ids: string[]) => ownershipStore.markDiscovered(ids), []);
  const dismissNote = useCallback(() => setUnlockNote(""), []);

  return {
    owned,
    discovered,
    unlockNote,
    dismissNote,
    markDiscovered,
    recheck: checkMilestones,
    milestones: MILESTONES,
  };
}
