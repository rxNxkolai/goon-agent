import { useCallback, useEffect, useRef, useState } from "react";
import { storageGet, storageSet } from "../lib/storage";
import {
  AGENT_TEMPLATES,
  type Agent,
  type AgentActivity,
  type AgentStatus,
  templateToAgent,
  duplicateAgent,
} from "../types/agents";
import { agentsApi } from "../api/agents";
import { supabase } from "../supabase";

const STORAGE_KEY_AGENTS = "ghost:agents:v1";
const STORAGE_KEY_AGENT_ACTIVITY = "ghost:agents:activity:v1";
const STORAGE_KEY_SEEDED = "ghost:agents:seeded:v1";
const STORAGE_KEY_DEFAULT_AGENT = "ghost:agents:default:v1";

const SEED_ROLES_ON_FIRST_RUN = ["inbox", "operator", "research", "calendar", "writer", "support"];

type Listener = () => void;
const listeners = new Set<Listener>();
function notifyAll() {
  listeners.forEach((l) => {
    try { l(); } catch { /* noop */ }
  });
}

function loadAgents(): Agent[] {
  return storageGet<Agent[]>(STORAGE_KEY_AGENTS, []);
}

function loadActivity(): AgentActivity[] {
  return storageGet<AgentActivity[]>(STORAGE_KEY_AGENT_ACTIVITY, []);
}

function persistAgents(next: Agent[]) {
  storageSet(STORAGE_KEY_AGENTS, next);
}

function persistActivity(next: AgentActivity[]) {
  // Keep only last 200 activity rows
  storageSet(STORAGE_KEY_AGENT_ACTIVITY, next.slice(-200));
}

function maybeSeed(): Agent[] {
  const already = storageGet<boolean>(STORAGE_KEY_SEEDED, false);
  if (already) return loadAgents();
  const seeded = AGENT_TEMPLATES
    .filter((t) => SEED_ROLES_ON_FIRST_RUN.includes(t.role))
    .map((t) => templateToAgent(t, { preset: true }));
  persistAgents(seeded);
  storageSet(STORAGE_KEY_SEEDED, true);
  return seeded;
}

async function getAuthToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch { return null; }
}

const STORAGE_KEY_BACKEND_SYNCED = "ghost:agents:backend_synced:v1";

async function syncWithBackend(): Promise<{ agents: Agent[]; defaultId: string | null } | null> {
  const token = await getAuthToken();
  if (!token) return null;
  try {
    const { agents: remote, default_id } = await agentsApi.list(token);
    if (remote.length > 0) {
      // Backend authoritative — overwrite local cache.
      persistAgents(remote);
      storageSet(STORAGE_KEY_BACKEND_SYNCED, true);
      return { agents: remote, defaultId: default_id };
    }
    // Backend empty — push any local rows we may have, then re-pull seeds.
    const local = loadAgents();
    if (local.length > 0 && !storageGet<boolean>(STORAGE_KEY_BACKEND_SYNCED, false)) {
      for (const a of local) {
        try { await agentsApi.create(token, a); } catch { /* skip duplicates */ }
      }
      const refetched = await agentsApi.list(token);
      persistAgents(refetched.agents);
      storageSet(STORAGE_KEY_BACKEND_SYNCED, true);
      return { agents: refetched.agents, defaultId: refetched.default_id };
    }
    return { agents: remote, defaultId: default_id };
  } catch {
    // Offline / 404 / 401 — stay local.
    return null;
  }
}

export function useAgents() {
  const [agents, setAgents] = useState<Agent[]>(() => {
    const loaded = loadAgents();
    if (loaded.length === 0) return maybeSeed();
    return loaded;
  });
  const [activity, setActivity] = useState<AgentActivity[]>(() => loadActivity());
  const [defaultAgentId, setDefaultAgentIdState] = useState<string | null>(() =>
    storageGet<string | null>(STORAGE_KEY_DEFAULT_AGENT, null),
  );

  // Subscribe to cross-component updates
  useEffect(() => {
    const refresh = () => {
      setAgents(loadAgents());
      setActivity(loadActivity());
      setDefaultAgentIdState(storageGet<string | null>(STORAGE_KEY_DEFAULT_AGENT, null));
    };
    listeners.add(refresh);
    return () => { listeners.delete(refresh); };
  }, []);

  // Wave 8 — sync with backend on mount (best-effort, falls back to local).
  // Wave 9 — pull recent server-side activity into the local cache so cards
  // can render real "what this agent just did" rows without a per-card fetch.
  const didSyncRef = useRef(false);
  useEffect(() => {
    if (didSyncRef.current) return;
    didSyncRef.current = true;
    (async () => {
      const result = await syncWithBackend();
      if (result) {
        setAgents(result.agents);
        if (result.defaultId !== null) {
          storageSet(STORAGE_KEY_DEFAULT_AGENT, result.defaultId);
          setDefaultAgentIdState(result.defaultId);
        }
      }
      // Pull recent activity for every agent.
      const token = await getAuthToken();
      if (token) {
        const live = (result?.agents ?? loadAgents());
        const merged: AgentActivity[] = [];
        for (const a of live) {
          try {
            const items = await agentsApi.listActivity(token, a.id, 5);
            for (const it of items) {
              merged.push({ agent_id: a.id, ts: new Date(it.ts * 1000).toISOString(), kind: it.kind as AgentActivity["kind"], summary: it.summary });
            }
          } catch { /* skip per-agent failures */ }
        }
        if (merged.length > 0) {
          merged.sort((a, b) => a.ts.localeCompare(b.ts));
          persistActivity(merged);
          setActivity(merged);
        }
      }
      notifyAll();
    })();
  }, []);

  const create = useCallback((agent: Agent) => {
    const next = [...loadAgents(), agent];
    persistAgents(next);
    setAgents(next);
    notifyAll();
    // Best-effort backend mirror.
    (async () => {
      const token = await getAuthToken();
      if (!token) return;
      try {
        const remote = await agentsApi.create(token, agent);
        // Replace optimistic local id with backend id if different.
        if (remote.id !== agent.id) {
          const updated = loadAgents().map((a) => (a.id === agent.id ? { ...remote } : a));
          persistAgents(updated);
          setAgents(updated);
          notifyAll();
        }
      } catch { /* keep local-only */ }
    })();
  }, []);

  const update = useCallback((id: string, patch: Partial<Agent>) => {
    const now = new Date().toISOString();
    const next = loadAgents().map((a) => (a.id === id ? { ...a, ...patch, updated_at: now } : a));
    persistAgents(next);
    setAgents(next);
    notifyAll();
    (async () => {
      const token = await getAuthToken();
      if (!token) return;
      try { await agentsApi.update(token, id, patch); } catch { /* local-only */ }
    })();
  }, []);

  const duplicate = useCallback((id: string): Agent | null => {
    const source = loadAgents().find((a) => a.id === id);
    if (!source) return null;
    const copy = duplicateAgent(source);
    const next = [...loadAgents(), copy];
    persistAgents(next);
    setAgents(next);
    notifyAll();
    (async () => {
      const token = await getAuthToken();
      if (!token) return;
      try {
        const remote = await agentsApi.create(token, copy);
        if (remote.id !== copy.id) {
          const updated = loadAgents().map((a) => (a.id === copy.id ? { ...remote } : a));
          persistAgents(updated);
          setAgents(updated);
          notifyAll();
        }
      } catch { /* keep local-only */ }
    })();
    return copy;
  }, []);

  const remove = useCallback((id: string) => {
    const next = loadAgents().filter((a) => a.id !== id);
    persistAgents(next);
    setAgents(next);
    notifyAll();
    (async () => {
      const token = await getAuthToken();
      if (!token) return;
      try { await agentsApi.archive(token, id); } catch { /* local-only */ }
    })();
  }, []);

  const setStatus = useCallback((id: string, status: AgentStatus, note?: string) => {
    update(id, { status });
    if (note) {
      logActivity({
        agent_id: id,
        ts: new Date().toISOString(),
        kind:
          status === "working" ? "task_started"
          : status === "error" ? "task_failed"
          : status === "waiting_approval" ? "approval_pending"
          : status === "idle" ? "task_done"
          : "note",
        summary: note,
      });
    }
  }, [update]);

  const setEnabled = useCallback((id: string, enabled: boolean) => {
    update(id, { enabled });
  }, [update]);

  const setDefaultAgent = useCallback((id: string | null) => {
    storageSet(STORAGE_KEY_DEFAULT_AGENT, id);
    setDefaultAgentIdState(id);
    notifyAll();
    if (id) {
      (async () => {
        const token = await getAuthToken();
        if (!token) return;
        try { await agentsApi.setDefault(token, id); } catch { /* local-only */ }
      })();
    }
  }, []);

  const logActivity = useCallback((entry: AgentActivity) => {
    const next = [...loadActivity(), entry];
    persistActivity(next);
    setActivity(next.slice(-200));
    notifyAll();
  }, []);

  const recentActivity = useCallback((agentId: string, limit = 5) => {
    return loadActivity()
      .filter((a) => a.agent_id === agentId)
      .slice(-limit)
      .reverse();
  }, []);

  const findById = useCallback((id: string | null | undefined) => {
    if (!id) return null;
    return agents.find((a) => a.id === id) ?? null;
  }, [agents]);

  const findByRole = useCallback((role: string) => {
    return agents.find((a) => a.role === role && a.enabled) ?? null;
  }, [agents]);

  return {
    agents,
    activity,
    defaultAgentId,
    create,
    update,
    duplicate,
    remove,
    setStatus,
    setEnabled,
    setDefaultAgent,
    logActivity,
    recentActivity,
    findById,
    findByRole,
  };
}

export type AgentsHook = ReturnType<typeof useAgents>;
