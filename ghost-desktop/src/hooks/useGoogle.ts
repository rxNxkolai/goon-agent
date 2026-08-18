import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";

const API_BASE_URL = BACKEND_BASE_URL;

type GoogleStatusResponse = {
  connected: boolean;
  expires_at: string | null;
  scope: string | null;
  account_email?: string | null;
  reason?: string | null;
};

async function parseApiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown };
    const d = body.detail;
    if (typeof d === "string" && d.length > 0) return d;
    if (Array.isArray(d) && d.length > 0) {
      // FastAPI validation errors: [{ loc, msg, type }]
      const first = d[0] as { msg?: unknown };
      if (first && typeof first.msg === "string") return first.msg;
    }
    if (d && typeof d === "object") {
      const obj = d as { message?: unknown; msg?: unknown };
      if (typeof obj.message === "string") return obj.message;
      if (typeof obj.msg === "string") return obj.msg;
    }
  } catch {
    // no-op
  }
  return `Request failed with status ${res.status}`;
}

export function useGoogle(
  session: Session | null,
  getAuthHeaders: () => Record<string, string>,
) {
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleExpiresAt, setGoogleExpiresAt] = useState<string | null>(null);
  const [googleScope, setGoogleScope] = useState<string | null>(null);
  const [googleAccountEmail, setGoogleAccountEmail] = useState<string | null>(null);
  const [googleReason, setGoogleReason] = useState<string | null>(null);
  const [isGoogleBusy, setIsGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  const resetGoogle = () => {
    setGoogleConnected(false);
    setGoogleExpiresAt(null);
    setGoogleScope(null);
    setGoogleAccountEmail(null);
    setGoogleReason(null);
  };

  const refreshGoogleStatus = async () => {
    if (!session) {
      resetGoogle();
      return;
    }
    setIsGoogleBusy(true);
    setGoogleError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/connect/google/status`, {
        method: "GET",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res));
      }
      const data: GoogleStatusResponse = await res.json();
      setGoogleConnected(Boolean(data.connected));
      setGoogleExpiresAt(data.expires_at);
      setGoogleScope(data.scope);
      setGoogleAccountEmail(data.account_email ?? null);
      setGoogleReason(data.reason ?? null);
    } catch (err) {
      setGoogleError(friendlyError(err, "google"));
    } finally {
      setIsGoogleBusy(false);
    }
  };

  const onConnectGoogle = async () => {
    if (!session || isGoogleBusy) return;
    setIsGoogleBusy(true);
    setGoogleError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/connect/google/start`, {
        method: "GET",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res));
      }
      const data = (await res.json()) as { url?: string };
      if (!data.url) {
        throw new Error("Missing Google auth URL");
      }
      // Beta-blocker fix (2026-05-02): in Electron, prefer the IPC bridge to
      // shell.openExternal so the OAuth URL always opens in the system
      // browser instead of a new Electron BrowserWindow (which previously
      // could render the backend JSON instead of redirecting).
      const electronShell = (window as unknown as {
        electronAPI?: { shell?: { openExternal?: (url: string) => Promise<boolean> } };
      }).electronAPI?.shell;
      if (electronShell?.openExternal) {
        await electronShell.openExternal(data.url);
      } else {
        window.open(data.url, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      // Never expose raw API JSON / response bodies to the user. Map common
      // failures to friendly copy and tell them how to recover.
      const raw = err instanceof Error ? err.message : String(err);
      let friendly =
        "Couldn't start the Google sign-in. Try again. If it keeps failing, restart Vance and try Settings, Connections.";
      if (/401|not authenticated/i.test(raw)) {
        friendly = "Your Vance session expired. Sign out and back in, then try Connect Google again.";
      } else if (/Google OAuth is not configured/i.test(raw)) {
        friendly = "Google sign-in isn't configured on this build. Contact the Vance team.";
        // Set the stable, machine-checkable reason so the UI's not_configured
        // branch does not depend on parsing the friendly copy string.
        setGoogleReason("not_configured");
      } else if (/Failed to fetch|NetworkError|ECONN/i.test(raw)) {
        friendly = "Couldn't reach the Vance backend. Make sure it's running, then retry.";
      }
      setGoogleError(friendly);
    } finally {
      setIsGoogleBusy(false);
    }
  };

  const onDisconnectGoogle = async () => {
    if (!session || isGoogleBusy) return;
    setIsGoogleBusy(true);
    setGoogleError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/connect/google/disconnect`, {
        method: "POST",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res));
      }
      resetGoogle();
      setGoogleReason("not_connected");
    } catch (err) {
      setGoogleError(friendlyError(err, "google"));
    } finally {
      setIsGoogleBusy(false);
    }
  };

  useEffect(() => {
    if (!session) {
      resetGoogle();
      return;
    }
    void refreshGoogleStatus();
  }, [session]);

  // Wave A — refresh immediately when an OAuth deep-link callback fires,
  // rather than waiting on the implicit session-change cycle. Removes the
  // "stuck on Connect Gmail" feel after a successful Google connect.
  useEffect(() => {
    if (!session) return;
    const onCallback = () => {
      void refreshGoogleStatus();
    };
    window.addEventListener("ghost:oauth-callback", onCallback);
    return () => window.removeEventListener("ghost:oauth-callback", onCallback);
  }, [session]);

  return {
    googleConnected,
    googleExpiresAt,
    googleScope,
    googleAccountEmail,
    googleReason,
    isGoogleBusy,
    googleError,
    resetGoogle,
    refreshGoogleStatus,
    onConnectGoogle,
    onDisconnectGoogle,
  };
}
