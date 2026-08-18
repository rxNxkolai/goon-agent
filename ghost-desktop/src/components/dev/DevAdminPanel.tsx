/**
 * Vance Dev Admin Panel — Ctrl+Shift+D x3 within 1s to open.
 * NEVER ships in production: dynamically imported behind import.meta.env.VITE_DEV_MODE.
 */
import { useCallback, useEffect, useRef, useState } from "react";

type BackendStatus = "checking" | "online" | "offline";

const THEMES: Array<{ id: string; color: string }> = [
  { id: "vance",   color: "#F4F2EE" },
  { id: "night",   color: "#0A0A0A" },
  { id: "library", color: "#F5F0E8" },
  { id: "garden",  color: "#E8EDE2" },
  { id: "studio",  color: "#F0EAE0" },
  { id: "flower",  color: "#F8EEF2" },
  { id: "cosmic",  color: "#0E0B18" },
  { id: "warm",    color: "#F2E8D8" },
];

const NAV_TARGETS: Array<{ label: string; view: string }> = [
  { label: "Home",      view: "workspace" },
  { label: "Tasks",     view: "tasks" },
  { label: "Agents",    view: "agents" },
  { label: "Approvals", view: "approvals" },
  { label: "Settings",  view: "settings" },
  { label: "Founder",   view: "founder" },
];

const SB_KEY = "sb-dyxzgpxefuyxgustwtul-auth-token";

const headerStyle: React.CSSProperties = {
  fontFamily: "Geist Mono, ui-monospace, monospace",
  fontSize: 11,
  color: "#888",
  textTransform: "uppercase",
  letterSpacing: "0.12em",
  flex: 1,
};

const sectionStyle: React.CSSProperties = {
  marginTop: 20,
  paddingTop: 16,
  borderTop: "1px solid #2A2A2A",
};

const sectionTitleStyle: React.CSSProperties = {
  fontFamily: "Geist, system-ui, sans-serif",
  fontWeight: 500,
  fontSize: 11,
  color: "#888",
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  marginBottom: 10,
};

const buttonBase: React.CSSProperties = {
  padding: "6px 12px",
  borderRadius: 6,
  fontSize: 12,
  fontFamily: "Geist, system-ui, sans-serif",
  cursor: "pointer",
  marginRight: 6,
  marginBottom: 6,
};

const primaryBtn: React.CSSProperties = {
  ...buttonBase,
  background: "#333",
  border: "1px solid #444",
  color: "#F0EFEC",
};

const dangerBtn: React.CSSProperties = {
  ...buttonBase,
  background: "transparent",
  border: "1px solid #A32D2D",
  color: "#A32D2D",
};

function DangerButton({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const onClick = () => {
    if (armed) {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      setArmed(false);
      onConfirm();
      return;
    }
    setArmed(true);
    timerRef.current = window.setTimeout(() => setArmed(false), 3000);
  };

  return (
    <button type="button" style={dangerBtn} onClick={onClick}>
      {armed ? "Confirm?" : label}
    </button>
  );
}

function pingGhostCore(): Promise<boolean> {
  return fetch("http://localhost:5055/health", { signal: AbortSignal.timeout(2000) })
    .then((r) => r.ok)
    .catch(() => false);
}

function pingOpenClaw(): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch { /* noop */ }
      resolve(ok);
    };
    const ws = new WebSocket("ws://127.0.0.1:18789");
    const timer = window.setTimeout(() => done(false), 2000);
    ws.onopen = () => { window.clearTimeout(timer); done(true); };
    ws.onerror = () => { window.clearTimeout(timer); done(false); };
    ws.onclose = () => { window.clearTimeout(timer); done(settled); };
  });
}

function StatusDot({ state }: { state: BackendStatus }) {
  const color = state === "online" ? "#4ADE80" : state === "offline" ? "#A32D2D" : "#666";
  return (
    <span
      aria-label={state}
      style={{
        display: "inline-block",
        width: 10,
        height: 10,
        borderRadius: "50%",
        background: color,
      }}
    />
  );
}

export default function DevAdminPanel() {
  const [isOpen, setIsOpen] = useState(false);
  const pressesRef = useRef<number[]>([]);
  const [activeTheme, setActiveTheme] = useState<string>(() => {
    try { return localStorage.getItem("vance:active-theme-id") || "vance"; } catch { return "vance"; }
  });
  const [coreStatus, setCoreStatus] = useState<BackendStatus>("checking");
  const [clawStatus, setClawStatus] = useState<BackendStatus>("checking");

  const refreshStatus = useCallback(async () => {
    setCoreStatus("checking");
    setClawStatus("checking");
    const [coreOk, clawOk] = await Promise.all([pingGhostCore(), pingOpenClaw()]);
    setCoreStatus(coreOk ? "online" : "offline");
    setClawStatus(clawOk ? "online" : "offline");
  }, []);

  // Triple Ctrl+Shift+D within 1s → open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
        return;
      }
      if (e.ctrlKey && e.shiftKey && (e.key === "D" || e.key === "d")) {
        e.preventDefault();
        const now = Date.now();
        const recent = pressesRef.current.filter((t) => now - t < 1000);
        recent.push(now);
        pressesRef.current = recent;
        if (recent.length >= 3) {
          pressesRef.current = [];
          setIsOpen(true);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen]);

  // Status ping when panel opens
  useEffect(() => {
    if (isOpen) void refreshStatus();
  }, [isOpen, refreshStatus]);

  if (!isOpen) return null;

  const onBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) setIsOpen(false);
  };

  const fakeSession = JSON.stringify({
    access_token: "dev-token",
    refresh_token: "dev-refresh",
    expires_at: 9999999999,
    token_type: "bearer",
    user: { id: "dev-user-id", email: "dev@example.com", role: "authenticated" },
  });

  const skipLogin = () => {
    try {
      localStorage.setItem(SB_KEY, fakeSession);
      localStorage.setItem("ghost:auth:session", fakeSession);
    } catch { /* noop */ }
    window.location.reload();
  };

  const clearSession = () => {
    try {
      localStorage.removeItem(SB_KEY);
      localStorage.removeItem("ghost:auth:session");
      localStorage.removeItem("ghost_onboarding_v2");
      localStorage.removeItem("ghost:last_view");
    } catch { /* noop */ }
    window.location.reload();
  };

  const setTheme = (id: string) => {
    try { localStorage.setItem("vance:active-theme-id", id); } catch { /* noop */ }
    setActiveTheme(id);
    window.location.reload();
  };

  const navigate = (view: string) => {
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view } }));
    setIsOpen(false);
  };

  const clearAll = () => {
    try { localStorage.clear(); } catch { /* noop */ }
    window.location.reload();
  };

  const resetOnboarding = () => {
    try {
      localStorage.removeItem("ghost_onboarding_v2");
      localStorage.removeItem("ghost_onboarding_step");
    } catch { /* noop */ }
    window.location.reload();
  };

  const forceCrash = () => {
    throw new Error("Dev admin: intentional crash");
  };

  const coreUrl = import.meta.env.VITE_GHOST_CORE_URL ?? "http://localhost:5055";

  return (
    <div
      role="dialog"
      aria-label="Vance dev admin panel"
      onClick={onBackdropClick}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(0,0,0,0.85)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: 520,
          maxHeight: "80vh",
          overflowY: "auto",
          background: "#1A1A1A",
          border: "1px solid #333",
          borderRadius: 12,
          padding: 24,
          color: "#F0EFEC",
          fontFamily: "Geist, system-ui, sans-serif",
          position: "relative",
        }}
      >
        <div style={{ display: "flex", alignItems: "center" }}>
          <span style={headerStyle}>DEV ADMIN</span>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={() => setIsOpen(false)}
          style={{
            position: "absolute",
            right: 16,
            top: 16,
            background: "transparent",
            border: "none",
            color: "#666",
            cursor: "pointer",
            fontSize: 18,
          }}
        >
          ×
        </button>

        {/* Section 1 — Auth */}
        <section style={sectionStyle}>
          <div style={sectionTitleStyle}>Auth</div>
          <button type="button" style={primaryBtn} onClick={skipLogin}>Skip login</button>
          <button type="button" style={primaryBtn} onClick={clearSession}>Clear session</button>
        </section>

        {/* Section 2 — Theme */}
        <section style={sectionStyle}>
          <div style={sectionTitleStyle}>Theme</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                title={t.id}
                onClick={() => setTheme(t.id)}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 4,
                  cursor: "pointer",
                  border: "1px solid #444",
                  background: t.color,
                  padding: 0,
                }}
              />
            ))}
          </div>
          <div style={{ marginTop: 8, fontFamily: "Geist Mono, ui-monospace, monospace", fontSize: 10, color: "#666" }}>
            current: {activeTheme}
          </div>
        </section>

        {/* Section 3 — Navigate */}
        <section style={sectionStyle}>
          <div style={sectionTitleStyle}>Navigate</div>
          {NAV_TARGETS.map((n) => (
            <button key={n.view} type="button" style={primaryBtn} onClick={() => navigate(n.view)}>
              {n.label}
            </button>
          ))}
        </section>

        {/* Section 4 — Backend status */}
        <section style={sectionStyle}>
          <div style={sectionTitleStyle}>Backend status</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontFamily: "Geist Mono, ui-monospace, monospace", fontSize: 12 }}>vance-core :5199</span>
              <StatusDot state={coreStatus} />
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontFamily: "Geist Mono, ui-monospace, monospace", fontSize: 12 }}>openclaw :18789</span>
              <StatusDot state={clawStatus} />
            </div>
          </div>
          <button type="button" style={primaryBtn} onClick={() => { void refreshStatus(); }}>Refresh</button>
          <div style={{ marginTop: 8, fontFamily: "Geist Mono, ui-monospace, monospace", fontSize: 10, color: "#555" }}>
            VITE_GHOST_CORE_URL = {coreUrl}
          </div>
        </section>

        {/* Section 5 — Danger */}
        <section style={sectionStyle}>
          <div style={{ ...sectionTitleStyle, color: "#A32D2D" }}>Danger</div>
          <DangerButton label="Clear localStorage" onConfirm={clearAll} />
          <DangerButton label="Reset onboarding"  onConfirm={resetOnboarding} />
          <DangerButton label="Force crash"       onConfirm={forceCrash} />
        </section>
      </div>
    </div>
  );
}
