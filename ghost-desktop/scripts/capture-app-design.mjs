// scripts/capture-app-design.mjs
// Before/after capture for the app-design pass. Renders the standalone Vite
// renderer (no Electron) and screenshots the high-value surfaces at desktop
// (1440) and narrow (390) widths.
//
//   node scripts/capture-app-design.mjs before
//   node scripts/capture-app-design.mjs after
//
// Surfaces that genuinely need Electron (native menus, IPC) are skipped and
// noted in the report; everything below renders under plain Vite.

import { chromium } from "playwright";
import { mkdir } from "fs/promises";
import { existsSync } from "fs";
import http from "http";

const PHASE = (process.argv[2] || "before").toLowerCase();
const BASE = "http://localhost:5173";
const OUT = `screenshots/app-design/${PHASE}`;
const FOUNDER_EMAIL = "dev@example.com";
const SUPABASE_AUTH_KEY = "sb-dyxzgpxefuyxgustwtul-auth-token";
const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 390, height: 844 };

function checkServer() {
  return new Promise((resolve) => {
    const req = http.request(BASE, { method: "GET", timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode != null && res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.end();
  });
}

function buildSession() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: "demo-access-token", refresh_token: "demo-refresh-token",
    expires_at: now + 60 * 60 * 24 * 30, expires_in: 60 * 60 * 24 * 30,
    token_type: "bearer", provider_token: null, provider_refresh_token: null,
    user: {
      id: "00000000-0000-0000-0000-000000000001", aud: "authenticated", role: "authenticated",
      email: FOUNDER_EMAIL, email_confirmed_at: new Date().toISOString(), phone: "",
      confirmed_at: new Date().toISOString(), last_sign_in_at: new Date().toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: { name: "Demo Founder" }, identities: [],
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    },
  };
}

async function seedAuthed(page, { onboardingDone = true } = {}) {
  await page.evaluate(({ supaKey, session, email, onboardingDone }) => {
    try { localStorage.setItem(supaKey, JSON.stringify(session)); } catch {}
    try { localStorage.setItem("ghost:auth:session", JSON.stringify({ user: { email }, access_token: "demo" })); } catch {}
    try { localStorage.setItem("vance:active-theme-id", "vance"); } catch {}
    if (onboardingDone) {
      try { localStorage.setItem("vance:onboarding:done", "1"); } catch {}
      try { localStorage.setItem("ghost_onboarding_v2", "completed"); } catch {}
    } else {
      try { localStorage.removeItem("vance:onboarding:done"); } catch {}
    }
  }, { supaKey: SUPABASE_AUTH_KEY, session: buildSession(), email: FOUNDER_EMAIL, onboardingDone });
}

async function clearAuth(page) {
  await page.evaluate(({ supaKey }) => {
    try { localStorage.removeItem(supaKey); } catch {}
    try { localStorage.removeItem("ghost:auth:session"); } catch {}
    try { localStorage.setItem("vance:active-theme-id", "vance"); } catch {}
  }, { supaKey: SUPABASE_AUTH_KEY });
}

async function setView(page, view) {
  await page.evaluate((v) => {
    try { localStorage.setItem("ghost:last_view", v); } catch {}
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: v } }));
  }, view);
}

async function clickByText(page, label) {
  await page.evaluate((txt) => {
    const els = Array.from(document.querySelectorAll("button, [role='tab'], a"));
    const m = els.find((b) => (b.textContent || "").trim() === txt);
    if (m) m.click();
  }, label);
}

async function goto(page, url) {
  try { await page.goto(url, { timeout: 5000, waitUntil: "domcontentloaded" }); } catch {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shoot(ctx, name, width, height, prep) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width, height });
  try {
    await prep(page);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false, timeout: 8000 });
    console.log("captured", `${OUT}/${name}.png`);
  } catch (err) {
    console.error("FAIL", name, String(err).slice(0, 160));
  } finally {
    await page.close();
  }
}

async function main() {
  if (!(await checkServer())) { console.error("Start `npm run dev` first."); process.exit(1); }
  if (!existsSync(OUT)) await mkdir(OUT, { recursive: true });

  const browser = await chromium.launch({ headless: true });

  for (const [suffix, vp] of [["1440", WIDE], ["390", NARROW]]) {
    const ctx = await browser.newContext({ viewport: vp });

    // Auth screen (signed out, choose mode)
    await shoot(ctx, `auth-${suffix}`, vp.width, vp.height, async (page) => {
      await goto(page, BASE); await clearAuth(page); await goto(page, BASE); await sleep(1200);
    });

    // Auth screen — email mode
    await shoot(ctx, `auth-email-${suffix}`, vp.width, vp.height, async (page) => {
      await goto(page, BASE); await clearAuth(page); await goto(page, BASE); await sleep(900);
      await clickByText(page, "Continue with email"); await sleep(500);
    });

    // Onboarding (authed, onboarding not done)
    await shoot(ctx, `onboarding-${suffix}`, vp.width, vp.height, async (page) => {
      await goto(page, BASE); await seedAuthed(page, { onboardingDone: false }); await goto(page, BASE); await sleep(1400);
    });

    // Authed app surfaces
    const views = [
      ["home", "home"], ["agents", "agents"], ["settings", "settings"],
      ["connectors", "connectors"], ["import", "import"], ["context", "context"],
      ["tasks", "tasks"], ["approvals", "approvals"], ["trust", "trust"],
      ["memory", "memory"], ["automations", "automations"], ["personalize", "personalize"],
    ];
    for (const [id, view] of views) {
      await shoot(ctx, `${id}-${suffix}`, vp.width, vp.height, async (page) => {
        await goto(page, BASE); await seedAuthed(page); await goto(page, BASE); await sleep(1100);
        await setView(page, view); await sleep(1100);
      });
    }

    // Settings tabs that carry copy
    for (const tab of ["Behavior", "Connections", "Personalization"]) {
      await shoot(ctx, `settings-${tab.toLowerCase()}-${suffix}`, vp.width, vp.height, async (page) => {
        await goto(page, BASE); await seedAuthed(page); await goto(page, BASE); await sleep(1000);
        await setView(page, "settings"); await sleep(900);
        await clickByText(page, tab); await sleep(600);
      });
    }

    await ctx.close();
  }

  // Overlay — its own window mode, fixed compact size.
  {
    const ctx = await browser.newContext({ viewport: { width: 460, height: 640 } });
    await shoot(ctx, `overlay`, 460, 640, async (page) => {
      await goto(page, `${BASE}/?overlay=true`); await sleep(1200);
    });
    await ctx.close();
  }

  await browser.close();
  console.log(`\nDone: ${PHASE}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
