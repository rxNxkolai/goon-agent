/**
 * useProjects — Project CRUD, active project state, localStorage persistence.
 *
 * Projects are lightweight containers: a name + a set of instructions that
 * are sent with every chat request when a project is active.
 *
 * Shape is future-proof for Supabase sync: project_id, project_name, and
 * project_instructions are all first-class fields.
 */

import { useState, useCallback, useMemo, useEffect } from "react";
import { STORAGE_KEYS, storageGet, storageSet } from "../lib/storage";

// ── Types ─────────────────────────────────────────────────────────────────────

export type Project = {
  id: string;
  name: string;
  instructions: string;
  accumulatedContext?: string;
  createdAt: number;
  updatedAt: number;
  // Vance v3 — optional folder mount for project-scoped file ops.
  folderPath?: string;
  archived?: boolean;
};

/** Structured payload sent with every /chat request when a project is active. */
export type ProjectContext = {
  project_id: string;
  project_name: string;
  project_instructions: string;
  accumulated_context?: string;
};

type ProjectsState = {
  projects: Project[];
  activeProjectId: string | null;
};

// ── Defaults ──────────────────────────────────────────────────────────────────

function loadState(): ProjectsState {
  const projects = storageGet<Project[]>(STORAGE_KEYS.projects, []);
  const activeProjectId = storageGet<string | null>(STORAGE_KEYS.activeProjectId, null);

  // Validate: if stored active ID no longer exists, clear it
  const idValid = projects.some((p) => p.id === activeProjectId);
  return {
    projects,
    activeProjectId: idValid ? activeProjectId : null,
  };
}

function persistState(state: ProjectsState): void {
  storageSet(STORAGE_KEYS.projects, state.projects);
  storageSet(STORAGE_KEYS.activeProjectId, state.activeProjectId);
  // Notify sibling hook instances (e.g. Sidebar + WorkspaceView) to re-sync
  window.dispatchEvent(new CustomEvent("ghost:projects-updated"));
}

function generateId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useProjects() {
  const [state, setState] = useState<ProjectsState>(() => loadState());

  const setAndPersist = useCallback((updater: (prev: ProjectsState) => ProjectsState) => {
    setState((prev) => {
      const next = updater(prev);
      persistState(next);
      return next;
    });
  }, []);

  // Re-sync from localStorage when another hook instance (e.g. Sidebar) writes a change
  useEffect(() => {
    const sync = () => setState(loadState());
    window.addEventListener("ghost:projects-updated", sync);
    return () => window.removeEventListener("ghost:projects-updated", sync);
  }, []);

  // Restore project when loading a chat that belongs to a project
  useEffect(() => {
    const handler = (e: Event) => {
      const projectId = (e as CustomEvent<{ projectId: string | null }>).detail?.projectId;
      setAndPersist((prev) => ({ ...prev, activeProjectId: projectId ?? null }));
    };
    window.addEventListener("ghost:restore-project", handler);
    return () => window.removeEventListener("ghost:restore-project", handler);
  }, [setAndPersist]);

  // ── CRUD ───────────────────────────────────────────────────────────────────

  const createProject = useCallback((name: string, instructions: string): Project => {
    const now = Date.now();
    const project: Project = { id: generateId(), name: name.trim(), instructions, createdAt: now, updatedAt: now };
    setAndPersist((prev) => ({ ...prev, projects: [...prev.projects, project] }));
    return project;
  }, [setAndPersist]);

  const updateProject = useCallback((id: string, patch: Partial<Pick<Project, "name" | "instructions">>) => {
    setAndPersist((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p
      ),
    }));
  }, [setAndPersist]);

  const deleteProject = useCallback((id: string) => {
    setAndPersist((prev) => ({
      projects: prev.projects.filter((p) => p.id !== id),
      activeProjectId: prev.activeProjectId === id ? null : prev.activeProjectId,
    }));
  }, [setAndPersist]);

  // ── Active project ─────────────────────────────────────────────────────────

  const setActiveProject = useCallback((id: string) => {
    setAndPersist((prev) => ({ ...prev, activeProjectId: id }));
  }, [setAndPersist]);

  const clearActiveProject = useCallback(() => {
    setAndPersist((prev) => ({ ...prev, activeProjectId: null }));
  }, [setAndPersist]);

  const activeProject = useMemo(
    () => state.projects.find((p) => p.id === state.activeProjectId),
    [state.projects, state.activeProjectId]
  );

  const appendProjectContext = useCallback((id: string, text: string) => {
    setAndPersist((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === id
          ? { ...p, accumulatedContext: [p.accumulatedContext, text].filter(Boolean).join("\n\n"), updatedAt: Date.now() }
          : p
      ),
    }));
  }, [setAndPersist]);

  /** Build the ProjectContext payload for API calls — undefined if no active project. */
  const projectContext: ProjectContext | undefined = useMemo(() => {
    if (!activeProject) return undefined;
    return {
      project_id: activeProject.id,
      project_name: activeProject.name,
      project_instructions: activeProject.instructions,
      ...(activeProject.accumulatedContext ? { accumulated_context: activeProject.accumulatedContext } : {}),
    };
  }, [activeProject]);

  // ── Vance v3 — folder-aware project APIs (Electron IPC w/ frontend fallback)
  type ProjectIPC = {
    invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  };
  const electronIPC: ProjectIPC | null = (() => {
    try {
      const api = (window as unknown as { electronAPI?: ProjectIPC }).electronAPI;
      return api && typeof api.invoke === "function" ? api : null;
    } catch { return null; }
  })();

  const createProjectWithFolder = useCallback(async (name: string, instructions: string): Promise<Project> => {
    const project = createProject(name, instructions);
    if (electronIPC) {
      try {
        const result = await electronIPC.invoke("project:create-folder", { projectId: project.id, name });
        const folderPath = typeof result === "object" && result && "path" in result
          ? (result as { path?: string }).path
          : undefined;
        if (folderPath) {
          updateProject(project.id, { name: project.name, instructions: project.instructions });
          setAndPersist((prev) => ({
            ...prev,
            projects: prev.projects.map((p) => p.id === project.id ? { ...p, folderPath, updatedAt: Date.now() } : p),
          }));
          return { ...project, folderPath };
        }
      } catch {
        // Bridge unavailable — project still created without folder mount.
      }
    }
    return project;
  }, [createProject, updateProject, setAndPersist, electronIPC]);

  const adoptProjectFolder = useCallback(async (projectId: string, folderPath: string): Promise<void> => {
    if (electronIPC) {
      try { await electronIPC.invoke("project:adopt-folder", { projectId, folderPath }); } catch { /* noop */ }
    }
    setAndPersist((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => p.id === projectId ? { ...p, folderPath, updatedAt: Date.now() } : p),
    }));
  }, [setAndPersist, electronIPC]);

  const openProjectFolder = useCallback(async (projectId: string): Promise<boolean> => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project?.folderPath) return false;
    if (electronIPC) {
      try {
        await electronIPC.invoke("project:open-folder", { projectId, folderPath: project.folderPath });
        return true;
      } catch { return false; }
    }
    return false;
  }, [state.projects, electronIPC]);

  const checkProjectExistence = useCallback(async (projectId: string): Promise<boolean> => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project?.folderPath) return true; // no folder mount = always "exists" virtually
    if (electronIPC) {
      try {
        const result = await electronIPC.invoke("project:check-existence", { projectId, folderPath: project.folderPath });
        return typeof result === "object" && result && "exists" in result
          ? Boolean((result as { exists?: boolean }).exists)
          : true;
      } catch { return true; }
    }
    return true;
  }, [state.projects, electronIPC]);

  const archiveProject = useCallback((id: string): void => {
    setAndPersist((prev) => ({
      ...prev,
      activeProjectId: prev.activeProjectId === id ? null : prev.activeProjectId,
      projects: prev.projects.map((p) => p.id === id ? { ...p, archived: true, updatedAt: Date.now() } : p),
    }));
  }, [setAndPersist]);

  const unarchiveProject = useCallback((id: string): void => {
    setAndPersist((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => p.id === id ? { ...p, archived: false, updatedAt: Date.now() } : p),
    }));
  }, [setAndPersist]);

  return {
    projects: state.projects,
    activeProjectId: state.activeProjectId,
    activeProject,
    projectContext,
    createProject,
    createProjectWithFolder,
    adoptProjectFolder,
    openProjectFolder,
    checkProjectExistence,
    archiveProject,
    unarchiveProject,
    updateProject,
    deleteProject,
    appendProjectContext,
    setActiveProject,
    clearActiveProject,
  };
}

export type ProjectsHook = ReturnType<typeof useProjects>;
