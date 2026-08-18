/**
 * waitlist.ts — client for /api/v3/waitlist endpoints.
 *
 * First-Tester Wave 2026-04-27. No auth required for signup or status
 * checks (open endpoints). Persists "passed" state in localStorage so
 * the gate is shown only once.
 */

import { BACKEND_BASE_URL } from "./backendConfig";

const PASSED_KEY = "ghost_waitlist_passed";
const EMAIL_KEY = "ghost_waitlist_email";

export type WaitlistStatus =
  | "unknown"
  | "pending"
  | "accepted"
  | "declined"
  | "onboarded";

export interface WaitlistResponse {
  id?: string;
  email: string;
  status: WaitlistStatus;
  is_founder?: boolean;
  redeemed_invite?: boolean;
}

export function hasPassedGate(): boolean {
  try {
    return localStorage.getItem(PASSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markGatePassed(email: string): void {
  try {
    localStorage.setItem(PASSED_KEY, "1");
    if (email) localStorage.setItem(EMAIL_KEY, email);
  } catch {
    // ignore storage failure
  }
}

export function getStoredEmail(): string {
  try {
    return localStorage.getItem(EMAIL_KEY) || "";
  } catch {
    return "";
  }
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(`${BACKEND_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      let detail = `Request failed (${res.status})`;
      try {
        const j = (await res.json()) as { detail?: string };
        if (j.detail) detail = j.detail;
      } catch {
        // ignore parse failure
      }
      throw new Error(detail);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(tid);
  }
}

export async function submitWaitlist(input: {
  email: string;
  referral?: string;
  note?: string;
  invite_code?: string;
  app_version?: string;
  platform?: string;
}): Promise<WaitlistResponse> {
  return postJson<WaitlistResponse>("/api/v3/waitlist", input);
}

export async function checkStatus(email: string): Promise<WaitlistResponse> {
  const url = `${BACKEND_BASE_URL}/api/v3/waitlist/status?email=${encodeURIComponent(email)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Status check failed (${res.status})`);
  return (await res.json()) as WaitlistResponse;
}
