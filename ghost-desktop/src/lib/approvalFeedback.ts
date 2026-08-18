/**
 * approvalFeedback — reject-with-feedback for native autonomy approvals.
 *
 * The native autonomy hook (`usePendingApprovals.skip`) resolves an approval
 * but drops any note. To carry the user's "why I rejected this" feedback
 * honestly, we POST to the EXISTING richer approvals route
 * `POST /api/v3/approvals/{id}/deny`, which accepts `{ note }` and resolves
 * the SAME approval object (shared APPROVAL_STORE / shared id). No backend
 * route is invented here — this is the note-capable sibling of the native
 * resolve, used only when the user actually wrote feedback.
 *
 * Mirrors the auth + circuit-breaker discipline of usePendingApprovals:
 * Bearer token from the active Supabase session, short abort timeout.
 */

import { BACKEND_BASE_URL } from "./backendConfig";
import { supabase } from "../supabase";

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  } catch {
    // supabase unavailable — fall through to unauthenticated headers
  }
  return { "Content-Type": "application/json" };
}

/**
 * Deny a native autonomy approval and persist a short feedback note.
 * Returns true on a 2xx response. Never throws — callers surface a toast.
 */
export async function denyWithFeedback(approvalId: string, note: string): Promise<boolean> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const res = await fetch(
      `${BACKEND_BASE_URL}/api/v3/approvals/${encodeURIComponent(approvalId)}/deny`,
      { method: "POST", headers: await authHeaders(), body: JSON.stringify({ note }), signal: ctrl.signal }
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(tid);
  }
}
