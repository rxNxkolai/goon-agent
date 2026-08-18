/**
 * useBackendTasks — Wave 5 hook driving the durable, background-runner-backed
 * task system on ghost-core (/api/v3/tasks).
 *
 * Use this in preference to useTaskEngine for operator-grade work that may:
 *   - exceed the /chat 180-second ceiling
 *   - need to survive frontend refresh / backend restart
 *   - require retry / approve / cancel semantics
 *
 * This hook keeps a client-side cache in React state; it polls the task
 * list every few seconds when mounted, and can optionally stream a single
 * task via SSE (see `subscribeToTask`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { backendStatus } from "../lib/backendStatus";
import { friendlyError } from "../lib/errorCopy";
import {
  approveBackendTask,
  cancelBackendTask,
  deleteBackendTask,
  enqueueBackendTask,
  getBackendTask,
  getBackendTaskLogs,
  listBackendTasks,
  retryBackendTask,
  streamBackendTask,
} from "../services/backendTasks";
import type {
  BackendTask,
  BackendTaskLog,
  BackendTaskStatus,
  EnqueueTaskInput,
} from "../services/backendTasks";
import { backendListToLocal } from "../services/taskAdapter";
import type { LocalTask } from "./useTaskEngine";

const LIST_POLL_INTERVAL_MS = 4000;
const LIST_POLL_FAIL_THRESHOLD = 3;
const LIST_BACKOFF_MAX_MS = 60_000;

export interface UseBackendTasksState {
  tasks: BackendTask[];
  /** LocalTask-shaped view for consumers that still read LocalTask. */
  localTasks: LocalTask[];
  loading: boolean;
  error: string | null;
  online: boolean;
  enqueue: (input: EnqueueTaskInput) => Promise<BackendTask>;
  cancel: (id: string) => Promise<void>;
  retry: (id: string) => Promise<BackendTask>;
  approve: (id: string) => Promise<BackendTask>;
  remove: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  fetchLogs: (id: string, limit?: number) => Promise<BackendTaskLog[]>;
  subscribeToTask: (
    id: string,
    handlers: {
      onTask?: (task: BackendTask) => void;
      onLog?: (log: BackendTaskLog) => void;
      onComplete?: (status: BackendTaskStatus) => void;
    }
  ) => () => void;
}

export function useBackendTasks(opts?: {
  pollInterval?: number;
  status?: BackendTaskStatus[];
  limit?: number;
}): UseBackendTasksState {
  const [tasks, setTasks] = useState<BackendTask[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState<boolean>(true);

  const failuresRef = useRef<number>(0);
  const delayRef = useRef<number>(opts?.pollInterval ?? LIST_POLL_INTERVAL_MS);

  const refresh = useCallback(async () => {
    // Circuit breaker: skip fetch while globally offline; back off locally.
    if (backendStatus.getStatus() === "offline") {
      delayRef.current = Math.min(delayRef.current * 2, LIST_BACKOFF_MAX_MS);
      setLoading(false);
      return;
    }
    try {
      const list = await listBackendTasks({
        status: opts?.status,
        limit: opts?.limit ?? 80,
      });
      setTasks(list);
      setError(null);
      setOnline(true);
      failuresRef.current = 0;
      delayRef.current = opts?.pollInterval ?? LIST_POLL_INTERVAL_MS;
    } catch (err) {
      failuresRef.current += 1;
      if (failuresRef.current >= LIST_POLL_FAIL_THRESHOLD) {
        setOnline(false);
        setError(friendlyError(err, "tasks"));
        delayRef.current = Math.min(
          delayRef.current * 2,
          LIST_BACKOFF_MAX_MS
        );
      }
    } finally {
      setLoading(false);
    }
  }, [opts?.status, opts?.limit, opts?.pollInterval]);

  // Poll loop with dynamic delay (grows on failure, resets on success).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      await refresh();
      if (cancelled) return;
      timer = setTimeout(tick, delayRef.current);
    };

    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  const enqueue = useCallback(async (input: EnqueueTaskInput) => {
    const task = await enqueueBackendTask(input);
    setTasks((prev) => {
      const without = prev.filter((t) => t.id !== task.id);
      return [task, ...without];
    });
    return task;
  }, []);

  const cancel = useCallback(async (id: string) => {
    await cancelBackendTask(id);
    await refresh();
  }, [refresh]);

  const retry = useCallback(async (id: string) => {
    const task = await retryBackendTask(id);
    setTasks((prev) => prev.map((t) => (t.id === id ? task : t)));
    return task;
  }, []);

  const approve = useCallback(async (id: string) => {
    const task = await approveBackendTask(id);
    setTasks((prev) => prev.map((t) => (t.id === id ? task : t)));
    return task;
  }, []);

  const remove = useCallback(async (id: string) => {
    await deleteBackendTask(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const fetchLogs = useCallback(
    async (id: string, limit = 200) => getBackendTaskLogs(id, limit),
    []
  );

  const subscribeToTask = useCallback(
    (
      id: string,
      handlers: {
        onTask?: (task: BackendTask) => void;
        onLog?: (log: BackendTaskLog) => void;
        onComplete?: (status: BackendTaskStatus) => void;
      }
    ) =>
      streamBackendTask(id, {
        onTask: (t) => {
          setTasks((prev) => prev.map((x) => (x.id === t.id ? t : x)));
          handlers.onTask?.(t);
        },
        onLog: handlers.onLog,
        onComplete: async (status) => {
          try {
            const fresh = await getBackendTask(id);
            setTasks((prev) => prev.map((x) => (x.id === id ? fresh : x)));
          } catch {
            /* ignore */
          }
          handlers.onComplete?.(status);
        },
      }),
    []
  );

  const localTasks = useMemo(() => backendListToLocal(tasks), [tasks]);

  return {
    tasks,
    localTasks,
    loading,
    error,
    online,
    enqueue,
    cancel,
    retry,
    approve,
    remove,
    refresh,
    fetchLogs,
    subscribeToTask,
  };
}
