import { useCallback, useEffect, useRef, useState } from "react";
import { identityStore } from "../lib/identity/store";
import type { Identity } from "../lib/identity/types";
import { getPersonality } from "../lib/identity/personalities";
import { mergeIdentityIntoPersona } from "../lib/identity/persona";
import { recordThemeVisited } from "../lib/identity/collectionStats";
import { ghostApi } from "../api/client";
import { useTheme } from "../providers/useTheme";

type WriteState = "idle" | "saving" | "saved" | "queued" | "error";

export function useIdentity(getToken: () => string | null) {
  const [identity, setIdentity] = useState<Identity>(() => identityStore.get());
  const [writeState, setWriteState] = useState<WriteState>("idle");
  const theme = useTheme();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Identity | null>(null);

  // Keep React state in sync with the store.
  useEffect(() => identityStore.subscribe(setIdentity), []);

  // Keep the live theme and the stored identity theme in sync (theme dots / gallery
  // change the theme via setActiveTheme; mirror it into identity).
  useEffect(() => {
    if (theme.activeId !== identity.themeId) identityStore.set({ themeId: theme.activeId });
  }, [theme.activeId, identity.themeId]);

  // Record every theme the user lands on, so the "Interior Decorator" milestone
  // can count distinct themes visited (see collectionStats.ts).
  useEffect(() => {
    recordThemeVisited(theme.activeId);
  }, [theme.activeId]);

  const flushPersona = useCallback(async () => {
    const id = pending.current;
    if (!id) return;
    const token = getToken();
    if (!token) {
      setWriteState("queued");
      return; // retried on next change or reconnect
    }
    setWriteState("saving");
    try {
      const profile = await ghostApi.getProfile(token).catch(() => ({ persona_md: "" }) as { persona_md: string });
      const next = mergeIdentityIntoPersona(profile.persona_md ?? "", id.name, getPersonality(id.personalityId), id.tone);
      await ghostApi.updatePersona(next, token);
      pending.current = null;
      setWriteState("saved");
    } catch {
      setWriteState("queued"); // keep pending, retry later
    }
  }, [getToken]);

  // Debounced persona write whenever name/personality/tone change.
  useEffect(() => {
    pending.current = identity;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flushPersona(), 600);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [identity.name, identity.personalityId, identity.tone, flushPersona]);

  // Retry a queued write when the network returns.
  useEffect(() => {
    const onOnline = () => void flushPersona();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [flushPersona]);

  const update = useCallback((patch: Partial<Identity>) => identityStore.set(patch), []);

  return { identity, update, writeState };
}
