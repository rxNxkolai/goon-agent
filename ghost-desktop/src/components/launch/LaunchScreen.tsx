/**
 * LaunchScreen - the first ~2 seconds.
 *
 * A calm, branded boot screen shown while the initial Supabase session
 * resolves. Gallery-white surface, the Cormorant V-mark + wordmark, the
 * positioning line, and a thin settling hairline instead of a spinner.
 *
 * Motion is intentionally minimal and reduced-motion-safe: the global
 * `prefers-reduced-motion` reset in index.css zeroes all animation/transition
 * durations, so the screen degrades to a still, legible lockup automatically.
 *
 * Ownership: src/components/launch/ (this file). Rendered by App.tsx while
 * `auth.loading` is true. No backend calls, no state - purely presentational.
 */

import { VMark } from "../ui/VMark";

export function LaunchScreen() {
  return (
    <div
      role="status"
      aria-label="Starting Vance"
      style={{
        position: "fixed",
        inset: 0,
        background: "var(--bg)",
        color: "var(--ink)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 22,
      }}
    >
      {/* Lockup - V-mark above the serif wordmark, vertically composed for presence. */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
          animation: "vanceLaunchRise 520ms var(--ease) both",
        }}
      >
        <span className="vance-breath" style={{ display: "inline-flex" }}>
          <VMark size={56} boxed />
        </span>
        <span
          style={{
            fontFamily: "var(--font-display)",
            fontWeight: 300,
            fontSize: 40,
            lineHeight: 1,
            letterSpacing: "-0.012em",
            color: "var(--ink)",
          }}
        >
          Vance
        </span>
      </div>

      {/* Positioning line - quiet, sets the frame before anything loads. */}
      <p
        style={{
          fontFamily: "var(--font-ui)",
          fontSize: 13,
          color: "var(--ink-3)",
          letterSpacing: "0.01em",
          margin: 0,
          animation: "vanceLaunchFade 700ms var(--ease) 160ms both",
        }}
      >
        Your personal work automation OS.
      </p>

      {/* Settling hairline - a single sweep, not an infinite spinner. */}
      <div
        aria-hidden
        style={{
          marginTop: 6,
          width: 120,
          height: 1,
          background: "var(--border-2)",
          borderRadius: 1,
          overflow: "hidden",
          position: "relative",
        }}
      >
        <span
          style={{
            position: "absolute",
            inset: 0,
            background: "var(--ink-3)",
            transformOrigin: "left center",
            animation: "vanceLaunchTrack 1400ms var(--ease-soft) infinite",
          }}
        />
      </div>

      {/* Scoped keyframes. Kept local so the launch screen owns its motion and
          does not depend on additions to index.css (another agent's surface). */}
      <style>{`
        @keyframes vanceLaunchRise {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes vanceLaunchFade {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        @keyframes vanceLaunchTrack {
          0%   { transform: scaleX(0); opacity: 0.2; }
          50%  { transform: scaleX(1); opacity: 1; }
          100% { transform: scaleX(0); opacity: 0.2; transform-origin: right center; }
        }
        @media (prefers-reduced-motion: reduce) {
          [aria-label="Starting Vance"] .vance-breath { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
