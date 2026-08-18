/**
 * uiEvents — tiny app-wide UI signal bus (UI revamp 2026-06-10).
 *
 * Decouples "I want a toast / the command palette / the shortcuts sheet" from
 * the components that render them. Any view can call these helpers; the hosts
 * (ToastHost, CommandPalette, ShortcutsCheatsheet — mounted in App.tsx) listen.
 * Window CustomEvents keep it dependency-free and HMR-safe.
 */

export type ToastType = "default" | "success" | "error";

export interface ToastDetail {
  id: string;
  message: string;
  type: ToastType;
  /** ms before auto-dismiss; 0 = sticky */
  duration: number;
}

export const UI_EVENTS = {
  toast: "vance:toast",
  commandPalette: "vance:command-palette",
  shortcuts: "vance:shortcuts",
  search: "vance:search-open", // pre-existing — fold into the palette
  approvalRequested: "vance:approval-requested", // fired when a new approval appears
  openReceipt: "vance:open-receipt", // ask the Tasks view to open one task's receipt
} as const;

let _seq = 0;
function nextId(): string {
  _seq += 1;
  return `t${_seq}`;
}

/** Show a transient confirmation toast. `toast("Copied", { type: "success" })`. */
export function toast(
  message: string,
  opts: { type?: ToastType; duration?: number } = {},
): void {
  const detail: ToastDetail = {
    id: nextId(),
    message,
    type: opts.type ?? "default",
    duration: opts.duration ?? 2200,
  };
  try {
    window.dispatchEvent(new CustomEvent(UI_EVENTS.toast, { detail }));
  } catch {
    /* SSR / no-window: no-op */
  }
}

/** Open the command palette (also bound to Cmd/Ctrl+K). */
export function openCommandPalette(): void {
  try { window.dispatchEvent(new CustomEvent(UI_EVENTS.commandPalette)); } catch { /* no-op */ }
}

/** Open the keyboard-shortcuts cheatsheet (also bound to "?"). */
export function openShortcuts(): void {
  try { window.dispatchEvent(new CustomEvent(UI_EVENTS.shortcuts)); } catch { /* no-op */ }
}

/** Open the conversation search modal (the existing SearchModal). */
export function openSearch(): void {
  try { window.dispatchEvent(new CustomEvent(UI_EVENTS.search)); } catch { /* no-op */ }
}

/** Signal that one or more new approvals are waiting. `useSoundEffects` chimes. */
export function emitApprovalRequested(): void {
  try { window.dispatchEvent(new CustomEvent(UI_EVENTS.approvalRequested)); } catch { /* no-op */ }
}

// Cross-view receipt intent (brief Phase 4 keyboard nav). The event covers a
// mounted Tasks view; the module mailbox covers the navigate-then-mount race,
// consumed exactly once on mount.
let _pendingReceiptTaskId: string | null = null;

/** Ask the Tasks view to open this task's receipt (drawer), wherever it is. */
export function requestOpenReceipt(taskId: string): void {
  _pendingReceiptTaskId = taskId;
  try {
    window.dispatchEvent(new CustomEvent(UI_EVENTS.openReceipt, { detail: { taskId } }));
  } catch { /* no-op */ }
}

/** One-shot read of a receipt intent that predates the Tasks view mount. */
export function consumePendingReceiptTask(): string | null {
  const t = _pendingReceiptTaskId;
  _pendingReceiptTaskId = null;
  return t;
}
