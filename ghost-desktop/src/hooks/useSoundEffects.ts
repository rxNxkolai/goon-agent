import { useEffect } from "react";
import { audioManager } from "../lib/audio/AudioManager";
import { UI_EVENTS } from "../lib/uiEvents";

/**
 * useSoundEffects — wires real app events to AudioManager chimes.
 *
 * Listens to existing window CustomEvents (no new polling): "ghost:taskCompleted"
 * is already dispatched by useActiveTasks when a task transitions to completed,
 * and "vance:approval-requested" is emitted from the Sidebar when the pending
 * approvals count grows. Chimes only play when sound is enabled (AudioManager
 * also enforces this and self-mutes on window blur).
 *
 * Mount once, app-wide (App.tsx), so chimes fire regardless of the active view.
 */
export function useSoundEffects(): void {
  useEffect(() => {
    const onComplete = () => audioManager.playChime("complete");
    const onApproval = () => audioManager.playChime("approval");

    window.addEventListener("ghost:taskCompleted", onComplete);
    window.addEventListener(UI_EVENTS.approvalRequested, onApproval);

    return () => {
      window.removeEventListener("ghost:taskCompleted", onComplete);
      window.removeEventListener(UI_EVENTS.approvalRequested, onApproval);
    };
  }, []);
}
