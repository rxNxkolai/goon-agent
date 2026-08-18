/**
 * AppErrorBoundary — top-level crash guard.
 *
 * A render-time exception anywhere in the tree (most often a view that didn't
 * guard a null or failed backend response) used to unmount the whole React
 * tree, leaving a silent white window that a plain reload did not reliably
 * recover. This boundary catches that and shows a calm, branded recovery card
 * with a one-tap reload, so a transient backend hiccup never reads as "the app
 * is broken".
 *
 * It is deliberately self-contained: no hooks, no backend calls, no theme
 * dependencies beyond CSS variables, so it can render even when the rest of the
 * app cannot.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, message: "" };

  static getDerivedStateFromError(error: unknown): State {
    const message = error instanceof Error ? error.message : String(error);
    return { failed: true, message };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Surface to the console for dev triage; never re-throw from here.
    console.error("[vance] uncaught render error", error, info?.componentStack);
  }

  private handleReload = () => {
    try {
      window.location.reload();
    } catch {
      /* noop */
    }
  };

  private handleRetry = () => {
    // Re-attempt a render without a full reload. Cheap and harmless: if the
    // underlying fault is still present the boundary simply catches it again.
    this.setState({ failed: false, message: "" });
  };

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <div
        role="alert"
        style={{
          position: "fixed",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "var(--bg, #FBFBFA)",
          color: "var(--ink, #16181C)",
          fontFamily:
            "'Hanken Grotesk', system-ui, -apple-system, 'Segoe UI', sans-serif",
          zIndex: 9999,
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 420,
            background: "var(--surface, #FFFFFF)",
            border: "1px solid var(--border-2, #DADCE0)",
            borderRadius: 16,
            boxShadow:
              "var(--shadow-1, 0 1px 2px rgba(26,26,26,0.04), 0 4px 14px rgba(26,26,26,0.055))",
            padding: "28px 26px",
            textAlign: "center",
          }}
        >
          <div
            aria-hidden
            style={{
              width: 40,
              height: 40,
              margin: "0 auto 16px",
              borderRadius: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "var(--bg-2, #F2F3F4)",
              color: "var(--ink-2, #5E6168)",
              fontSize: 20,
              fontWeight: 600,
            }}
          >
            V
          </div>
          <h1
            style={{
              margin: "0 0 8px",
              fontSize: 18,
              fontWeight: 600,
              letterSpacing: "-0.01em",
            }}
          >
            Vance hit a snag
          </h1>
          <p
            style={{
              margin: "0 0 20px",
              fontSize: 14,
              lineHeight: 1.5,
              color: "var(--ink-2, #5E6168)",
            }}
          >
            Something in the interface stopped responding, usually a brief
            backend hiccup. Your work is safe. Reload to pick up where you left
            off.
          </p>
          <div
            style={{
              display: "flex",
              gap: 10,
              justifyContent: "center",
              flexWrap: "wrap",
            }}
          >
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                appearance: "none",
                border: "none",
                cursor: "pointer",
                padding: "10px 18px",
                borderRadius: 10,
                fontSize: 14,
                fontWeight: 600,
                background: "var(--accent, #16181C)",
                color: "var(--bg-3, #FFFFFF)",
              }}
            >
              Reload Vance
            </button>
            <button
              type="button"
              onClick={this.handleRetry}
              style={{
                appearance: "none",
                cursor: "pointer",
                padding: "10px 18px",
                borderRadius: 10,
                fontSize: 14,
                fontWeight: 500,
                background: "transparent",
                color: "var(--ink-2, #5E6168)",
                border: "1px solid var(--border-2, #DADCE0)",
              }}
            >
              Try again
            </button>
          </div>
          {this.state.message && (
            <p
              style={{
                margin: "18px 0 0",
                fontSize: 11,
                lineHeight: 1.4,
                color: "var(--ink-3, #71757C)",
                fontFamily:
                  "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                wordBreak: "break-word",
              }}
            >
              {this.state.message}
            </p>
          )}
        </div>
      </div>
    );
  }
}
