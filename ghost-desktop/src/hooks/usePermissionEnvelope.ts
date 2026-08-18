/**
 * usePermissionEnvelope — POSTs envelope decisions to vance-core.
 *
 * The canonical endpoint is `/api/v3/approvals/{id}/decide` but at the time
 * of writing the payload contract for full envelopes (vs. simple approvals)
 * is still being finalized backend-side. We POST the structured decision and
 * tolerate 404/422 by returning a "scaffolded" result — the UI shows an
 * honest "pending wire-up" state instead of pretending the call landed.
 */

import { useCallback, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";

export type EnvelopeApprovalMode =
  | "strict"
  | "scoped_autonomy"
  | "full_autonomy_with_caps";

export type EnvelopeMemoryPolicy = "read_only" | "propose_writes" | "auto_save";

export type EnvelopeExternalActionPolicy =
  | "ask_each"
  | "ask_external"
  | "free_within_caps";

export interface Envelope {
  taskSummary: string;
  allowedScopes: string[];
  deniedScopes: string[];
  budgetUSD: number;
  durationMinutes: number;
  approvalMode: EnvelopeApprovalMode;
  memoryPolicy: EnvelopeMemoryPolicy;
  externalActionPolicy: EnvelopeExternalActionPolicy;
  refusalRules: string[];
}

export type EnvelopeDecision =
  | { kind: "approve" }
  | { kind: "edit"; envelope: Envelope }
  | { kind: "deny"; reason?: string };

export type SubmitResult =
  | { kind: "delivered"; id: string }
  | { kind: "scaffolded"; reason: string };

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token)
      return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return { "Content-Type": "application/json" };
}

export function usePermissionEnvelope() {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<SubmitResult | null>(null);

  const submit = useCallback(
    async (envelopeId: string, decision: EnvelopeDecision): Promise<SubmitResult> => {
      setSubmitting(true);
      setError(null);
      const headers = await authHeaders();
      const body = JSON.stringify({
        decision: decision.kind,
        envelope: decision.kind === "edit" ? decision.envelope : undefined,
        reason: decision.kind === "deny" ? decision.reason : undefined,
      });
      try {
        const res = await fetch(
          `${BACKEND_BASE_URL}/api/v3/approvals/${encodeURIComponent(envelopeId)}/decide`,
          { method: "POST", headers, body },
        );
        if (res.status === 404 || res.status === 422 || res.status === 405) {
          const r: SubmitResult = { kind: "scaffolded", reason: `endpoint returned ${res.status}` };
          setLastResult(r);
          setSubmitting(false);
          return r;
        }
        if (!res.ok) {
          const msg = `decide-failed-${res.status}`;
          setError(msg);
          setSubmitting(false);
          const r: SubmitResult = { kind: "scaffolded", reason: msg };
          setLastResult(r);
          return r;
        }
        const r: SubmitResult = { kind: "delivered", id: envelopeId };
        setLastResult(r);
        setSubmitting(false);
        return r;
      } catch (e) {
        const msg = e instanceof Error ? e.message : "submit-error";
        setError(msg);
        setSubmitting(false);
        const r: SubmitResult = { kind: "scaffolded", reason: msg };
        setLastResult(r);
        return r;
      }
    },
    [],
  );

  return { submit, submitting, error, lastResult };
}
