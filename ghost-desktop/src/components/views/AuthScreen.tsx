/**
 * Vance v3 - Auth screen. Editorial, gallery-white, single column.
 *
 * Two honest ways in, both Supabase:
 *  1. Continue with Google - supabase.auth.signInWithOAuth({ provider: "google" }).
 *     In Electron we skip the in-window redirect and open the returned URL in
 *     the system browser; completion arrives back through the ghost://auth/callback
 *     deep link that useAuth already handles (exchangeCodeForSession).
 *  2. Email magic link - supabase.auth.signInWithOtp(...). The proven path,
 *     unchanged. Completion also flows through the same deep-link callback.
 *
 * Brand: ONE ochre accent is reserved for trust/approvals elsewhere; this
 * screen stays in the ink ramp. Cormorant for the wordmark + headline (never
 * below 28px), Geist for body/UI, Geist Mono for the trust micro-line.
 */
import { useState } from "react";
import { supabase } from "../../supabase";
import { VMark } from "../ui/VMark";

/** Open a URL in the system browser when running under Electron, else a tab. */
async function openExternal(url: string): Promise<void> {
  const shell = (window as unknown as {
    electronAPI?: { shell?: { openExternal?: (u: string) => Promise<boolean> } };
  }).electronAPI?.shell;
  if (shell?.openExternal) {
    await shell.openExternal(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/** ghost://auth/callback under Electron; web origin otherwise. */
function redirectTarget(): string {
  return typeof window !== "undefined" && (window as unknown as { electronAPI?: unknown }).electronAPI
    ? "ghost://auth/callback"
    : window.location.origin;
}

function GoogleGlyph() {
  // Google "G", full color. Decorative; the button label carries the meaning.
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden focusable="false" style={{ display: "block", flexShrink: 0 }}>
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  );
}

export function AuthScreen() {
  const [mode, setMode] = useState<"choose" | "email">("choose");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false); // magic-link in flight
  const [googleBusy, setGoogleBusy] = useState(false); // oauth handoff in flight
  const [error, setError] = useState<string | null>(null);

  const friendlyAuthError = (e: unknown): string => {
    const msg = e instanceof Error ? e.message : "";
    if (/rate|too many|429/i.test(msg)) return "A bit too many tries. Wait a minute, then try again.";
    if (/network|fetch|connect/i.test(msg)) return "Couldn't reach sign-in. Check your connection and try again.";
    if (/not configured|provider/i.test(msg)) return "That sign-in method isn't configured on this build. Try the other option.";
    return "We couldn't sign you in. Try again in a moment.";
  };

  const handleGoogle = async () => {
    setGoogleBusy(true);
    setError(null);
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: redirectTarget(),
          // In Electron we drive the browser ourselves so the OAuth page opens
          // in the system browser, not an in-app window.
          skipBrowserRedirect: true,
        },
      });
      if (error) throw error;
      if (data?.url) await openExternal(data.url);
    } catch (e) {
      setError(friendlyAuthError(e));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSendLink = async () => {
    if (!email.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: redirectTarget() },
      });
      if (error) throw error;
      setSent(true);
    } catch (e) {
      setError(friendlyAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        height: "100vh",
        width: "100vw",
        background: "var(--bg)",
        color: "var(--ink)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 40,
      }}
    >
      <div
        className="ghost-fade-in"
        style={{ width: "100%", maxWidth: 392, display: "flex", flexDirection: "column", alignItems: "center" }}
      >
        {/* Lockup */}
        <div style={{ display: "flex", alignItems: "center", gap: 11, marginBottom: 30 }}>
          <VMark size={30} boxed />
          <span
            style={{
              fontFamily: "var(--font-display)",
              fontWeight: 300,
              fontSize: 29,
              letterSpacing: "-0.012em",
              color: "var(--ink)",
              lineHeight: 1,
            }}
          >
            Vance
          </span>
        </div>

        {/* Headline + positioning */}
        <h1
          style={{
            fontFamily: "var(--font-display)",
            fontWeight: 300,
            fontSize: 34,
            lineHeight: 1.12,
            letterSpacing: "-0.012em",
            color: "var(--ink)",
            margin: 0,
            marginBottom: 10,
            textAlign: "center",
          }}
        >
          Your personal work automation OS.
        </h1>
        <p
          style={{
            fontFamily: "var(--font-ui)",
            fontSize: 13.5,
            color: "var(--ink-2)",
            lineHeight: 1.55,
            textAlign: "center",
            margin: "0 0 28px",
            maxWidth: 348,
          }}
        >
          Vance builds and runs small teams of AI agents, tailored to you, to get real work done on your computer, with you in control. Sign in to begin.
        </p>

        {/* Body card */}
        <div style={{ width: "100%" }}>
          {sent ? (
            <div className="v-card ghost-fade-in" style={{ padding: 20, textAlign: "center" }}>
              <div
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 10,
                  letterSpacing: "0.14em",
                  textTransform: "uppercase",
                  color: "var(--ink-3)",
                  marginBottom: 8,
                }}
              >
                Check your inbox
              </div>
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 13.5, color: "var(--ink)", marginBottom: 4 }}>
                Magic link sent.
              </p>
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)" }}>
                Open the link we emailed <strong style={{ color: "var(--ink-2)", fontWeight: 500 }}>{email}</strong> to finish signing in.
              </p>
              <button
                className="v-btn v-btn--ghost"
                onClick={() => { setSent(false); setMode("choose"); }}
                style={{ marginTop: 16, fontSize: 12.5 }}
              >
                Use a different method
              </button>
            </div>
          ) : mode === "choose" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Primary: Google */}
              <button
                onClick={() => void handleGoogle()}
                disabled={googleBusy}
                className="v-btn v-btn--ghost v-btn--lg"
                style={{ width: "100%", justifyContent: "center", gap: 10, background: "var(--surface)" }}
              >
                <GoogleGlyph />
                {googleBusy ? "Opening Google…" : "Continue with Google"}
              </button>

              {/* Divider */}
              <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "2px 0" }}>
                <span style={{ flex: 1, height: 0.5, background: "var(--border-2)" }} />
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 9.5,
                    letterSpacing: "0.14em",
                    textTransform: "uppercase",
                    color: "var(--ink-4)",
                  }}
                >
                  or
                </span>
                <span style={{ flex: 1, height: 0.5, background: "var(--border-2)" }} />
              </div>

              {/* Secondary: email magic link */}
              <button
                onClick={() => setMode("email")}
                className="v-btn v-btn--subtle v-btn--lg"
                style={{ width: "100%", justifyContent: "center" }}
              >
                Continue with email
              </button>

              {error && (
                <p style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--error)", marginTop: 4, textAlign: "center" }}>
                  {error}
                </p>
              )}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void handleSendLink(); }}
                className="v-input"
                autoFocus
              />
              <button
                onClick={() => void handleSendLink()}
                disabled={busy || !email.trim()}
                className="v-btn v-btn--primary v-btn--lg"
                style={{ width: "100%", justifyContent: "center" }}
              >
                {busy ? "Sending…" : "Send magic link"}
              </button>
              <button
                onClick={() => { setMode("choose"); setError(null); }}
                className="v-btn v-btn--ghost"
                style={{ width: "100%", justifyContent: "center", fontSize: 12.5 }}
              >
                Back
              </button>
              {error && (
                <p style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--error)", marginTop: 4, textAlign: "center" }}>
                  {error}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Trust line - local-first, approvals, BYOK. Quiet, in mono. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginTop: 26,
            fontFamily: "var(--font-mono)",
            fontSize: 10,
            letterSpacing: "0.06em",
            color: "var(--ink-3)",
            flexWrap: "wrap",
            justifyContent: "center",
          }}
        >
          <span>Local-first</span>
          <span aria-hidden style={{ color: "var(--ink-4)" }}>·</span>
          <span>Asks before anything risky</span>
          <span aria-hidden style={{ color: "var(--ink-4)" }}>·</span>
          <span>Your own model key</span>
        </div>
      </div>
    </div>
  );
}
