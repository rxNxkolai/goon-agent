import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../supabase";

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  // `loading` is true until the first getSession() resolves. App.tsx shows the
  // branded LaunchScreen during this window so AuthScreen never flashes for
  // users who already have a valid session.
  const [loading, setLoading] = useState(true);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [isAuthBusy, setIsAuthBusy] = useState(false);

  useEffect(() => {
    const loadSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          setAuthError(error.message);
          return;
        }
        setSession(data.session);
      } finally {
        // First resolution complete (success or error) — release the launch gate.
        setLoading(false);
      }
    };
    void loadSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      // Any auth-state change means we have a definitive answer; never keep
      // the launch gate up past the first signal.
      setLoading(false);
    });

    // Deep-link OAuth callback — main process forwards ghost://auth/callback
    // URLs from the OS. We parse the tokens off the fragment or exchange the
    // code and hand the session to Supabase.
    type DeepLinkAPI = {
      deepLink?: { onCallback: (cb: (url: string) => void) => () => void };
    };
    const electronAPI = (typeof window !== "undefined"
      ? ((window as unknown) as { electronAPI?: DeepLinkAPI }).electronAPI
      : undefined);
    let unsubscribeDeepLink: (() => void) | undefined;
    if (electronAPI?.deepLink?.onCallback) {
      unsubscribeDeepLink = electronAPI.deepLink.onCallback(async (url: string) => {
        try {
          const u = new URL(url);
          const hash = u.hash.startsWith("#") ? u.hash.slice(1) : u.hash;
          const frag = new URLSearchParams(hash);
          const access_token = frag.get("access_token");
          const refresh_token = frag.get("refresh_token");
          if (access_token && refresh_token) {
            const { error } = await supabase.auth.setSession({ access_token, refresh_token });
            if (error) setAuthError(error.message);
          } else {
            const code = u.searchParams.get("code");
            if (code) {
              const { error } = await supabase.auth.exchangeCodeForSession(code);
              if (error) setAuthError(error.message);
            }
          }
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : "OAuth callback failed.");
        } finally {
          // Wave A — broadcast to anyone polling provider/connection state
          // (useGoogle, useSessions, GhostStatus) so they refetch immediately
          // instead of waiting up to 15 s for the next poll tick.
          try {
            window.dispatchEvent(new CustomEvent("ghost:oauth-callback", { detail: { url } }));
          } catch {
            // CustomEvent unavailable — non-fatal; pollers will catch up next tick.
          }
        }
      });
    }

    return () => {
      subscription.unsubscribe();
      unsubscribeDeepLink?.();
    };
  }, []);

  const onSignUp = async () => {
    if (!authEmail.trim() || !authPassword) {
      setAuthError("Email and password are required.");
      return;
    }
    setIsAuthBusy(true);
    setAuthError("");
    const { error } = await supabase.auth.signUp({
      email: authEmail.trim(),
      password: authPassword,
    });
    if (error) {
      setAuthError(error.message);
    } else {
      setAuthError("Sign-up successful. Check your email if confirmation is required.");
    }
    setIsAuthBusy(false);
  };

  const onLogIn = async () => {
    if (!authEmail.trim() || !authPassword) {
      setAuthError("Email and password are required.");
      return;
    }
    setIsAuthBusy(true);
    setAuthError("");
    const { error } = await supabase.auth.signInWithPassword({
      email: authEmail.trim(),
      password: authPassword,
    });
    if (error) {
      setAuthError(error.message);
    }
    setIsAuthBusy(false);
  };

  const onLogOut = async () => {
    setIsAuthBusy(true);
    setAuthError("");
    const { error } = await supabase.auth.signOut();
    if (error) {
      setAuthError(error.message);
    }
    setIsAuthBusy(false);
    return !error; // return true if logout succeeded
  };

  /**
   * Sign out of ALL sessions for this user (every device, every tab).
   * Uses Supabase's global scope. Returns true on success.
   */
  const onLogOutEverywhere = async () => {
    setIsAuthBusy(true);
    setAuthError("");
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) setAuthError(error.message);
    setIsAuthBusy(false);
    return !error;
  };

  /**
   * Begin TOTP enrollment. Returns a QR code URI + secret the user scans
   * into Authy / Google Authenticator / 1Password. The caller must then
   * call `mfaVerifyEnrollment(factorId, code)` with the 6-digit code.
   */
  const mfaBeginEnrollment = async (): Promise<
    | { ok: true; factorId: string; qr: string; secret: string; uri: string }
    | { ok: false; error: string }
  > => {
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp" });
    if (error || !data) return { ok: false, error: error?.message ?? "Could not start MFA enrollment." };
    return {
      ok: true,
      factorId: data.id,
      qr: data.totp.qr_code,
      secret: data.totp.secret,
      uri: data.totp.uri,
    };
  };

  const mfaVerifyEnrollment = async (factorId: string, code: string): Promise<{ ok: boolean; error?: string }> => {
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error || !challenge.data) {
      return { ok: false, error: challenge.error?.message ?? "Could not start MFA challenge." };
    }
    const verify = await supabase.auth.mfa.verify({
      factorId,
      challengeId: challenge.data.id,
      code: code.trim(),
    });
    if (verify.error) return { ok: false, error: verify.error.message };
    return { ok: true };
  };

  const mfaListFactors = async () => {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const, totp: data.totp ?? [], all: data.all ?? [] };
  };

  const mfaUnenroll = async (factorId: string) => {
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  };

  const getAuthHeaders = (): Record<string, string> => {
    const token = session?.access_token;
    if (!token) {
      // Return headers without auth — backend will return a clean 401
      return { "Content-Type": "application/json" };
    }
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
  };

  return {
    session,
    loading,
    authEmail,
    setAuthEmail,
    authPassword,
    setAuthPassword,
    authError,
    isAuthBusy,
    onSignUp,
    onLogIn,
    onLogOut,
    onLogOutEverywhere,
    mfaBeginEnrollment,
    mfaVerifyEnrollment,
    mfaListFactors,
    mfaUnenroll,
    getAuthHeaders,
  };
}
