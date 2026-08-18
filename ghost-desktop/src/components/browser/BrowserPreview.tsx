/**
 * BrowserPreview — live page preview built from execution-stream browser events.
 *
 * Renders, from the live workflow state, a small "what the agent sees right now"
 * card: the latest screenshot, the current URL, the page title, and a compact
 * browser-action line.
 *
 * Honesty contract:
 *   - This component does NOT call useExecutionStream. The owning view passes
 *     ``exec.state`` (or the relevant fields) down as props. One stream, one
 *     source of truth.
 *   - It renders NOTHING (returns null) when there is no screenshot and no URL
 *     yet. There is no fake chrome, no skeleton browser frame, no placeholder
 *     address bar — if the agent has not surfaced a page, we show nothing.
 *
 * Owned file: src/components/browser/*.
 */

import { useState, type ReactElement } from "react";
import { IconWorld, IconPhotoOff } from "@tabler/icons-react";
import type { LiveWorkflowState } from "../../hooks/useExecutionStream";
import {
  resolveScreenshotUrl,
  prettyUrl,
  browserActionLine,
} from "./browserPreviewUtils";

export interface BrowserPreviewProps {
  /** Latest screenshot reference from the stream (absolute or backend-relative). */
  latestScreenshot: string;
  /** Current page URL from browser_state_updated / screenshot_available events. */
  currentUrl: string;
  /** Current page title from the same events. */
  pageTitle: string;
  /** Current step event — used for the compact browser-action line. */
  currentStep: LiveWorkflowState["currentStep"];
  /** Whether the run is still live (drives the "live" dot). Defaults to false. */
  live?: boolean;
  /** Optional className passthrough for layout from the owning view. */
  className?: string;
  /** Optional style passthrough for layout from the owning view. */
  style?: React.CSSProperties;
}

/**
 * Convenience adapter: derive props from a full LiveWorkflowState.
 *
 * Lets the owning view mount ``<BrowserPreview {...browserPreviewPropsFromState(exec.state, live)} />``
 * without hand-threading each field.
 */
export function browserPreviewPropsFromState(
  state: LiveWorkflowState,
  live?: boolean,
): BrowserPreviewProps {
  return {
    latestScreenshot: state.latestScreenshot,
    currentUrl: state.currentUrl,
    pageTitle: state.pageTitle,
    currentStep: state.currentStep,
    live,
  };
}

export function BrowserPreview({
  latestScreenshot,
  currentUrl,
  pageTitle,
  currentStep,
  live = false,
  className,
  style,
}: BrowserPreviewProps): ReactElement | null {
  const [imgFailed, setImgFailed] = useState(false);

  const shot = resolveScreenshotUrl(latestScreenshot);
  const url = (currentUrl || "").trim();
  const title = (pageTitle || "").trim();

  // Honest empty state: nothing to preview yet → render nothing.
  if (!shot && !url) return null;

  const display = prettyUrl(url);
  const action = browserActionLine(
    currentStep?.summary ?? "",
    currentStep?.tool_name ?? "",
    currentStep?.status ?? "",
  );

  return (
    <figure
      className={className}
      style={{
        margin: 0,
        border: "0.5px solid var(--border)",
        borderRadius: "var(--r-md, 10px)",
        background: "var(--surface)",
        overflow: "hidden",
        boxShadow: "var(--shadow-sm, none)",
        ...style,
      }}
    >
      {/* Address row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 12px",
          borderBottom: shot && !imgFailed ? "0.5px solid var(--border)" : "none",
          background: "var(--bg-2)",
        }}
      >
        <IconWorld
          size={13}
          stroke={1.6}
          aria-hidden
          style={{ color: "var(--ink-3)", flexShrink: 0 }}
        />
        {display ? (
          <span
            title={url}
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              color: "var(--ink-2)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              minWidth: 0,
              flex: 1,
            }}
          >
            {display}
          </span>
        ) : (
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              color: "var(--ink-3)",
              flex: 1,
            }}
          >
            Browser
          </span>
        )}
        {live && (
          <span
            aria-label="Live"
            title="Live"
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: "var(--accent, var(--ink))",
              flexShrink: 0,
              animation: "vbp-pulse 1.6s var(--ease-out, ease-in-out) infinite",
            }}
          />
        )}
      </div>

      {/* Screenshot */}
      {shot && !imgFailed && (
        <div style={{ position: "relative", background: "var(--bg-2)" }}>
          <img
            src={shot}
            alt={title ? `Page preview: ${title}` : "Live page preview"}
            onError={() => setImgFailed(true)}
            style={{
              display: "block",
              width: "100%",
              height: "auto",
              maxHeight: 240,
              objectFit: "cover",
              objectPosition: "top center",
            }}
          />
        </div>
      )}

      {/* Honest fallback when a screenshot was referenced but failed to load. */}
      {shot && imgFailed && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "14px 12px",
            color: "var(--ink-3)",
            fontFamily: "var(--font-ui)",
            fontSize: 12,
          }}
        >
          <IconPhotoOff size={14} stroke={1.6} aria-hidden />
          <span>Screenshot unavailable.</span>
        </div>
      )}

      {/* Caption: page title + compact browser-action line */}
      {(title || action) && (
        <figcaption
          style={{
            padding: "8px 12px 10px",
            borderTop: shot && !imgFailed ? "0.5px solid var(--border)" : "none",
          }}
        >
          {title && (
            <div
              style={{
                fontFamily: "var(--font-ui)",
                fontSize: 12.5,
                fontWeight: 500,
                color: "var(--ink)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {title}
            </div>
          )}
          {action && (
            <div
              style={{
                marginTop: title ? 3 : 0,
                fontFamily: "var(--font-mono)",
                fontSize: 11,
                color: "var(--ink-3)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {action}
            </div>
          )}
        </figcaption>
      )}

      <style>{`@keyframes vbp-pulse { 0%,100% { opacity: 1 } 50% { opacity: 0.35 } }`}</style>
    </figure>
  );
}
