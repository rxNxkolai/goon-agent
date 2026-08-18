/**
 * useTheaterModel — composes the five live hooks into one normalized model.
 *
 * The drill-in opt-in execution stream (spec 5.6) is owned here too: the model
 * does NOT auto-connect; the shell calls watchRun()/stopWatch() when a drill-in
 * with a requestId opens/closes.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAgents } from "../../../hooks/useAgents";
import { useActiveTasks } from "../../../hooks/useActiveTasks";
import { useActivityFeed } from "../../../hooks/useActivityFeed";
import { usePendingApprovals } from "../../../hooks/usePendingApprovals";
import { useExecutionStream } from "../../../hooks/useExecutionStream";
import { buildTheaterModel } from "./buildTheaterModel";
import type { TheaterModel } from "./types";

export interface TheaterModelBundle {
  model: TheaterModel;
  /** Pending-approval actions, passed straight through to the source hook. */
  approve: (id: string, edits?: { body?: string }) => Promise<void>;
  skip: (id: string) => Promise<void>;
  refreshApprovals: () => void;
  /** Execution-stream opt-in (drill-in only). */
  isLiveConnected: boolean;
  watchRun: (requestId: string) => void;
  stopWatch: () => void;
}

export function useTheaterModel(): TheaterModelBundle {
  const { agents, activity: agentActivity, defaultAgentId } = useAgents();
  const tasks = useActiveTasks();
  const feed = useActivityFeed(50);
  const approvalsApi = usePendingApprovals();
  const exec = useExecutionStream();

  // A coarse clock so lifecycle decay (done/failed/handoff windows) advances
  // even when no source data changes. Sourced from a timer, not Date.now() in
  // render, to keep this hook render-pure.
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);

  const model = useMemo(
    () =>
      buildTheaterModel({
        agents,
        agentActivity,
        defaultAgentId,
        tasks,
        feedEntries: feed.entries,
        feedError: feed.error,
        approvals: approvalsApi.approvals,
        approvalsError: approvalsApi.error,
        exec: { isConnected: exec.isConnected, state: exec.state },
        now,
      }),
    [
      agents,
      agentActivity,
      defaultAgentId,
      tasks,
      feed.entries,
      feed.error,
      approvalsApi.approvals,
      approvalsApi.error,
      exec.isConnected,
      exec.state,
      now,
    ],
  );

  const watchRun = useCallback((requestId: string) => exec.connect(requestId), [exec]);
  const stopWatch = useCallback(() => exec.disconnect(), [exec]);

  return {
    model,
    approve: approvalsApi.approve,
    skip: approvalsApi.skip,
    refreshApprovals: approvalsApi.refresh,
    isLiveConnected: exec.isConnected,
    watchRun,
    stopWatch,
  };
}
