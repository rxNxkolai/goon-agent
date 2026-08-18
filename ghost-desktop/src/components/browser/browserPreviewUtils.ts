/**
 * browserPreviewUtils — pure helpers for the live browser-action preview.
 *
 * Kept side-effect free so the preview component stays a thin presentational
 * layer. Honest by construction: every helper returns an empty value rather
 * than a placeholder when the underlying data is missing.
 */

import { BACKEND_BASE_URL } from "../../lib/backendConfig";

/**
 * Resolve a screenshot reference into a loadable URL.
 *
 * The execution stream may emit either an absolute URL (http/https/data/blob)
 * or a backend-relative path (e.g. ``/artifacts/run/step-3.png``). Relative
 * paths are joined onto the live backend base URL so the preview keeps working
 * even when the launcher fell back to a non-default port.
 *
 * Returns "" for anything empty or unrecognised — never a fake frame.
 */
export function resolveScreenshotUrl(raw: string): string {
  const s = (raw || "").trim();
  if (!s) return "";
  if (/^(https?:|data:|blob:)/i.test(s)) return s;
  if (s.startsWith("/")) return `${BACKEND_BASE_URL}${s}`;
  return "";
}

/**
 * Collapse a full URL into a compact, human-readable host + path label.
 *
 * Strips the scheme and a leading ``www.`` so the preview header reads like a
 * browser address chip rather than a raw href. Falls back to the trimmed
 * input if the value is not a parseable URL.
 */
export function prettyUrl(raw: string): string {
  const s = (raw || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    const host = u.host.replace(/^www\./i, "");
    const path = u.pathname === "/" ? "" : u.pathname;
    return `${host}${path}${u.search}`;
  } catch {
    return s.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  }
}

/**
 * Build the compact "browser action" line from the current step event.
 *
 * Prefers a human summary; otherwise composes ``tool · status``. Returns ""
 * when there is nothing meaningful to show, so the caller can omit the line.
 */
export function browserActionLine(
  summary: string,
  toolName: string,
  status: string,
): string {
  const sum = (summary || "").trim();
  if (sum) return sum;
  const tool = (toolName || "").trim();
  const st = (status || "").trim();
  if (tool && st) return `${tool} · ${st}`;
  return tool || st || "";
}
