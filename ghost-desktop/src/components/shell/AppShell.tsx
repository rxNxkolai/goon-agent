/**
 * Vance v3 — AppShell. AppRail · main. (YC rebuild Task 0, 2026-07-17.)
 * Titlebar is OS-native chrome only. The five-tab AppRail replaces the old
 * Sidebar; RightRail and the BooDock are retired from the shell (Pulse-style
 * peripherals live inside views now, and the cute layer is frozen for YC).
 * Sidebar.tsx / RightRail.tsx stay on disk, reachable via git if revived.
 */
import type { ReactNode } from "react";
import { AppRail } from "../engine/AppRail";
import { ToastHost } from "../ui/ToastHost";
import { ConnectionStatus } from "../system/ConnectionStatus";
import { ThemePersonality } from "../themes/ThemePersonality";
import type { View } from "../../App";

interface Props {
  active: View;
  onNavigate: (view: View) => void;
  userEmail?: string | null;
  isOnline: boolean;
  showRightRail: boolean;
  children: ReactNode;
}

export function AppShell({ active, onNavigate, isOnline, children }: Props) {
  // Elevation discipline — one explicit stacking order so chrome always reads
  // above the document surface:
  //   0  main content surface (the reading plane)
  //   3  AppRail (persistent chrome; its popovers layer higher locally)
  return (
    <div style={{ display: "flex", height: "100vh", width: "100vw", background: "var(--bg)", color: "var(--ink)", overflow: "hidden" }}>
      <ThemePersonality />
      <ToastHost />
      <ConnectionStatus />
      <AppRail active={active} onNavigate={onNavigate} isOnline={isOnline} />
      <main style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--bg)", position: "relative", zIndex: 0, minWidth: 0 }}>
        <div
          key={active}
          style={{ position: "relative", zIndex: 0, flex: 1, width: "100%", maxWidth: "min(100%, 1680px)", alignSelf: "center", display: "flex", flexDirection: "column", overflow: "hidden", animation: "vancePageEnter 220ms cubic-bezier(0.16, 1, 0.3, 1) both" }}
        >
          {children}
        </div>
      </main>
    </div>
  );
}
