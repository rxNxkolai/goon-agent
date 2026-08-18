/**
 * useExecutionStream — SSE hook for live workflow execution updates.
 *
 * Connects to the Vance Core SSE endpoint and incrementally merges
 * events into a live workflow state.  Falls back gracefully if the
 * stream is unavailable.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { toFriendly } from "../lib/errorCopy";

const API_BASE = BACKEND_BASE_URL;

// -------------------------------------------------------------------------
// Types
// -------------------------------------------------------------------------

export type StreamEventType =
  | "workflow_started"
  | "workflow_completed"
  | "workflow_failed"
  | "step_started"
  | "step_succeeded"
  | "step_failed"
  | "step_retrying"
  | "step_waiting_approval"
  | "step_cancelled"
  | "step_feedback"
  | "agent_reasoning"
  | "screenshot_available"
  | "browser_state_updated"
  | "computer_state_updated"
  | "heartbeat";

export type StreamEvent = {
  event_id: string;
  timestamp: number;
  event_type: StreamEventType;
  request_id: string;
  user_id: string;
  workflow_id: string;
  step_id: string;
  tool_name: string;
  summary: string;
  status: string;
  risk: string;
  retry_count: number;
  screenshot_url: string;
  current_url: string;
  page_title: string;
  step_index: number;
  total_steps: number;
  metadata: Record<string, unknown>;
};

export type WorkflowStatus =
  | "idle"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "timeout";

export type LiveWorkflowState = {
  status: WorkflowStatus;
  events: StreamEvent[];
  currentStep: StreamEvent | null;
  latestScreenshot: string;
  currentUrl: string;
  pageTitle: string;
  stepIndex: number;
  totalSteps: number;
  error: string | null;
  /** Live status text from step_feedback events (e.g. "Opening Notepad…") */
  liveStatus: string;
  /** Live routing/cost metadata surfaced as badges (agent, mode, model, cost). */
  meta: { agent?: string; mode?: string; modelTier?: string; costUsd?: number };
};

type UseExecutionStreamReturn = {
  /** Whether the SSE connection is open */
  isConnected: boolean;
  /** Full live workflow state */
  state: LiveWorkflowState;
  /** Connect to a request stream */
  connect: (requestId: string) => void;
  /** Disconnect from the stream */
  disconnect: () => void;
};

// -------------------------------------------------------------------------
// Initial state
// -------------------------------------------------------------------------

const INITIAL_STATE: LiveWorkflowState = {
  status: "idle",
  events: [],
  currentStep: null,
  latestScreenshot: "",
  currentUrl: "",
  pageTitle: "",
  stepIndex: -1,
  totalSteps: -1,
  error: null,
  liveStatus: "",
  meta: {},
};

// -------------------------------------------------------------------------
// Hook
// -------------------------------------------------------------------------

export function useExecutionStream(): UseExecutionStreamReturn {
  const [isConnected, setIsConnected] = useState(false);
  const [state, setState] = useState<LiveWorkflowState>({ ...INITIAL_STATE });
  const esRef = useRef<EventSource | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleEvent = useCallback((raw: MessageEvent) => {
    try {
      const event: StreamEvent = JSON.parse(raw.data);

      setState((prev) => {
        const events = [...prev.events, event].slice(-200);
        const next: LiveWorkflowState = { ...prev, events };

        switch (event.event_type) {
          case "workflow_started":
            next.status = "running";
            next.totalSteps = event.total_steps;
            next.error = null;
            break;

          case "step_started":
            next.status = "running";
            next.currentStep = event;
            next.stepIndex = event.step_index;
            next.totalSteps =
              event.total_steps > 0 ? event.total_steps : prev.totalSteps;
            break;

          case "step_succeeded":
            next.currentStep = event;
            next.stepIndex = event.step_index;
            if (event.screenshot_url)
              next.latestScreenshot = event.screenshot_url;
            if (event.current_url) next.currentUrl = event.current_url;
            if (event.page_title) next.pageTitle = event.page_title;
            break;

          case "step_failed":
            next.currentStep = event;
            break;

          case "step_retrying":
            next.status = "running";
            next.currentStep = event;
            break;

          case "step_feedback":
            // Instant early-feedback before the step executes
            next.liveStatus = event.summary || "";
            break;

          case "agent_reasoning": {
            // Carries routing/cost metadata (agent_selected, execution_mode,
            // usage) — surface it as live badges. Cost accumulates across calls.
            const md = event.metadata || {};
            const m = { ...prev.meta };
            if (typeof md.agent === "string") m.agent = md.agent;
            if (typeof md.mode === "string") m.mode = md.mode;
            if (typeof md.model_tier === "string") m.modelTier = md.model_tier;
            if (typeof md.estimated_cost_usd === "number")
              m.costUsd = (m.costUsd || 0) + md.estimated_cost_usd;
            next.meta = m;
            if (event.summary) next.liveStatus = event.summary;
            break;
          }

          case "step_waiting_approval":
            next.status = "waiting";
            next.currentStep = event;
            next.liveStatus = "Waiting for approval…";
            break;

          case "screenshot_available":
            if (event.screenshot_url)
              next.latestScreenshot = event.screenshot_url;
            if (event.current_url) next.currentUrl = event.current_url;
            if (event.page_title) next.pageTitle = event.page_title;
            break;

          case "browser_state_updated":
            if (event.current_url) next.currentUrl = event.current_url;
            if (event.page_title) next.pageTitle = event.page_title;
            if (event.screenshot_url)
              next.latestScreenshot = event.screenshot_url;
            break;

          case "computer_state_updated":
            if (event.screenshot_url)
              next.latestScreenshot = event.screenshot_url;
            break;

          case "workflow_completed":
            next.status = "completed";
            next.currentStep = null;
            next.liveStatus = "";
            break;

          case "workflow_failed":
            // Distinguish timeout from other failures so the UI can show
            // a specific "timed out" message rather than a generic error.
            if (event.metadata?.reason === "timeout") {
              next.status = "timeout";
              // Prefer the backend's own honest summary; otherwise calm copy.
              next.error =
                event.summary || toFriendly(new DOMException("timed out", "AbortError"));
            } else {
              next.status = "failed";
              next.error = event.summary || toFriendly("workflow_failed");
            }
            next.liveStatus = "";
            break;

          case "heartbeat":
            // No state change needed
            break;
        }

        return next;
      });
    } catch {
      // Ignore parse errors from malformed events
    }
  }, []);

  const connect = useCallback(
    (requestId: string) => {
      // Close existing connection
      if (esRef.current) {
        esRef.current.close();
      }

      // Reset state
      setState({ ...INITIAL_STATE, status: "running" });

      const url = `${API_BASE}/stream/${requestId}`;
      const es = new EventSource(url);
      esRef.current = es;

      // Watchdog: if no terminal event arrives, never leave the UI stuck on
      // "working…" forever — flip to a timeout state after 3 minutes.
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => {
        setState((prev) =>
          prev.status === "running" || prev.status === "waiting"
            ? { ...prev, status: "timeout", error: toFriendly(new DOMException("timed out", "AbortError")) }
            : prev);
      }, 180000);

      es.onopen = () => setIsConnected(true);

      // Listen for all event types
      const eventTypes: StreamEventType[] = [
        "workflow_started",
        "workflow_completed",
        "workflow_failed",
        "step_started",
        "step_succeeded",
        "step_failed",
        "step_retrying",
        "step_waiting_approval",
        "step_cancelled",
        "step_feedback",
        "agent_reasoning",
        "screenshot_available",
        "browser_state_updated",
        "computer_state_updated",
        "heartbeat",
      ];

      for (const type of eventTypes) {
        es.addEventListener(type, handleEvent);
      }

      es.addEventListener("stream_end", () => {
        if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = null; }
        es.close();
        setIsConnected(false);
      });

      es.onerror = () => {
        // SSE auto-reconnects by default; if it fails permanently,
        // readyState will be CLOSED — mark the run failed so the UI never
        // hangs on a half-open "working" state.
        if (es.readyState === EventSource.CLOSED) {
          setIsConnected(false);
          setState((prev) =>
            prev.status === "running" || prev.status === "waiting"
              ? { ...prev, status: "failed", error: prev.error || toFriendly(new TypeError("Failed to fetch")) }
              : prev);
        }
      };
    },
    [handleEvent],
  );

  const disconnect = useCallback(() => {
    if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = null; }
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    setIsConnected(false);
  }, []);

  // Clear the watchdog as soon as a terminal state is reached.
  useEffect(() => {
    if ((state.status === "completed" || state.status === "failed" || state.status === "timeout")
        && timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, [state.status]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (esRef.current) esRef.current.close();
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  return { isConnected, state, connect, disconnect };
}
