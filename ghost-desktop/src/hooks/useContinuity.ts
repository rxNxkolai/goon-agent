/**
 * useContinuity — Ghost's short-term intent memory.
 *
 * Detects user phrases like "continue that", "retry last task", "try again",
 * "finish what you were doing", "pick up where we left off", and resolves
 * them to the most relevant prior task from useTaskEngine.
 *
 * Returns a function `resolveContinuity(prompt)` that returns one of:
 *   - { kind: "expand"; resolvedPrompt: string; source: LocalTask }
 *   - { kind: "retry";  source: LocalTask }
 *   - { kind: "none" }  // no continuity intent detected
 *
 * This makes the composer feel like it remembers Ghost's last job without
 * requiring any backend memory plumbing.
 */
import { useCallback } from "react";
import type { LocalTask, TaskEngine } from "./useTaskEngine";

const CONTINUE_PATTERNS: RegExp[] = [
  /^(please\s+)?continue(\s+that|\s+the\s+task|\s+where\s+you\s+left\s+off)?[\.\s!?]*$/i,
  /^(please\s+)?keep\s+going[\.\s!?]*$/i,
  /^(please\s+)?resume[\.\s!?]*$/i,
  /^(please\s+)?pick\s+up\s+where\s+(we|you)\s+left\s+off[\.\s!?]*$/i,
  /^(please\s+)?finish(\s+what\s+you\s+(were\s+)?doing)?[\.\s!?]*$/i,
  /^(please\s+)?proceed[\.\s!?]*$/i,
  /^(please\s+)?go\s+on[\.\s!?]*$/i,
];

const RETRY_PATTERNS: RegExp[] = [
  /^(please\s+)?retry(\s+(that|the\s+last(\s+task)?|it))?[\.\s!?]*$/i,
  /^(please\s+)?try\s+again[\.\s!?]*$/i,
  /^(please\s+)?run\s+(that|the\s+last\s+(task|one))\s+again[\.\s!?]*$/i,
  /^(please\s+)?do\s+it\s+again[\.\s!?]*$/i,
];

export type ContinuityResult =
  | { kind: "expand"; resolvedPrompt: string; source: LocalTask; intent: "continue" }
  | { kind: "retry";  resolvedPrompt: string; source: LocalTask; intent: "retry" }
  | { kind: "none" };

function matches(prompt: string, patterns: RegExp[]): boolean {
  const trimmed = prompt.trim();
  if (trimmed.length === 0 || trimmed.length > 60) return false;
  return patterns.some((p) => p.test(trimmed));
}

/** Pick the most relevant prior task for a continuity intent.
 *  Priority: a running/paused/interrupted task > last failed > last completed. */
function pickContinuitySource(tasks: LocalTask[], intent: "continue" | "retry"): LocalTask | null {
  if (tasks.length === 0) return null;
  if (intent === "retry") {
    // prefer the most recent failed task, then the most recent completed
    const lastFailed = tasks.find((t) => t.status === "failed" || t.status === "interrupted");
    if (lastFailed) return lastFailed;
    const lastDone = tasks.find((t) => t.status === "succeeded");
    if (lastDone) return lastDone;
    return tasks[0];
  }
  // intent === "continue"
  const inFlight = tasks.find((t) => t.status === "paused" || t.status === "interrupted" || t.status === "waiting_approval");
  if (inFlight) return inFlight;
  const lastFailed = tasks.find((t) => t.status === "failed");
  if (lastFailed) return lastFailed;
  return tasks[0];
}

export function useContinuity(engine: TaskEngine) {
  const resolveContinuity = useCallback((prompt: string): ContinuityResult => {
    if (matches(prompt, CONTINUE_PATTERNS)) {
      const source = pickContinuitySource(engine.tasks, "continue");
      if (!source) return { kind: "none" };
      // Expand into a full prompt that gives Ghost the original goal + a pointer to where we left off.
      const lastStep = source.currentStep || source.logs.slice().reverse().find((l) => l.level === "step" || l.level === "info")?.message;
      const resolved = lastStep
        ? `Continue the earlier task: "${source.prompt}". Last thing you were doing: ${lastStep}. Pick up from there and finish.`
        : `Continue the earlier task: "${source.prompt}". Pick up from where you left off and finish it.`;
      return { kind: "expand", resolvedPrompt: resolved, source, intent: "continue" };
    }
    if (matches(prompt, RETRY_PATTERNS)) {
      const source = pickContinuitySource(engine.tasks, "retry");
      if (!source) return { kind: "none" };
      const resolved = source.failureReason
        ? `Retry this task: "${source.prompt}". The previous attempt failed with: ${source.failureReason}. Try a different approach.`
        : `Retry this task: "${source.prompt}".`;
      return { kind: "retry", resolvedPrompt: resolved, source, intent: "retry" };
    }
    return { kind: "none" };
  }, [engine.tasks]);

  return { resolveContinuity };
}
