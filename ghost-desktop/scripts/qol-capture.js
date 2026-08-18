// scripts/qol-capture.js — visual verification of new QOL surfaces.
// Run with the dev server on PZ_BASE (default :5181) and backend on :5199.
import { chromium } from "playwright";
import { mkdir } from "fs/promises";
import { existsSync } from "fs";

const BASE = process.env.PZ_BASE || "http://localhost:5181";
const OUT = "../../ghost-web/docs/launch/higgsfield-launch/shots/qol";
const SUPA = "sb-dyxzgpxefuyxgustwtul-auth-token";
const EMAIL = "dev@example.com";

function session() {
  const now = Math.floor(Date.now() / 1000);
  return { access_token: "demo-access-token", refresh_token: "demo", expires_at: now + 2592000,
    expires_in: 2592000, token_type: "bearer",
    user: { id: "00000000-0000-0000-0000-000000000001", aud: "authenticated", role: "authenticated",
      email: EMAIL, app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: { name: "Demo" }, created_at: new Date().toISOString(), updated_at: new Date().toISOString() } };
}
async function inject(page, onboardingDone) {
  await page.evaluate(({ supa, sess, email, done }) => {
    try { localStorage.setItem(supa, JSON.stringify(sess)); } catch {}
    try { localStorage.setItem("ghost:auth:session", JSON.stringify({ user: { email }, access_token: "demo" })); } catch {}
    try { localStorage.setItem("ghost_onboarding_v2", "completed"); } catch {}
    try { if (done) localStorage.setItem("vance:onboarding:done", "1"); else localStorage.removeItem("vance:onboarding:done"); } catch {}
  }, { supa: SUPA, sess: session(), email: EMAIL, done: onboardingDone });
}
async function main() {
  if (!existsSync(OUT)) await mkdir(OUT, { recursive: true });
  const b = await chromium.launch({ headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.goto(BASE, { waitUntil: "domcontentloaded" }).catch(() => {});
  await inject(p, false);
  await p.goto(BASE, { waitUntil: "domcontentloaded" }).catch(() => {});
  await p.waitForTimeout(2000);
  await p.screenshot({ path: `${OUT}/firstwin.png` });
  console.log("captured firstwin");

  await inject(p, true);
  await p.goto(BASE, { waitUntil: "domcontentloaded" }).catch(() => {});
  await p.waitForTimeout(1500);
  await p.keyboard.press("Control+k");
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}/command-palette.png` });
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  console.log("captured command-palette");

  for (const v of ["trust", "memory"]) {
    await p.evaluate((view) => window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view } })), v);
    await p.waitForTimeout(1600);
    await p.screenshot({ path: `${OUT}/${v}.png` });
    console.log("captured", v);
  }
  await ctx.close();
  await b.close();
  console.log("DONE ->", OUT);
}
main().catch((e) => { console.error(e); process.exit(1); });
