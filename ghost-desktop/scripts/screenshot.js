// scripts/screenshot.js
// Vance Sprint 6, Section 14 — automated UI screenshot capture.
// Captures every primary surface + home in all 8 themes.
// Run with `npm run dev` already serving on localhost:5173.

import { chromium } from "playwright";
import { mkdir } from "fs/promises";
import { existsSync } from "fs";
import http from "http";

const BASE = "http://localhost:5173";
const OUT = "screenshots/current";
const VIEWPORT = { width: 1440, height: 900 };
const NAV_TIMEOUT = 3000;
const RENDER_WAIT = 900;

// Supabase auth key — find it dynamically by inspecting the env, or hardcode the project ref.
const SUPABASE_AUTH_KEY = "sb-dyxzgpxefuyxgustwtul-auth-token";
const FOUNDER_EMAIL = "dev@example.com";

const SURFACES = [
  { id: "home-idle",                 view: "home",      tab: null },
  { id: "tasks",                     view: "tasks",     tab: null },
  { id: "agents-team",               view: "agents",    tab: "Team" },
  { id: "agents-templates",          view: "agents",    tab: "Templates" },
  { id: "approvals",                 view: "approvals", tab: null },
  { id: "settings-personalization",  view: "settings",  tab: "Personalization" },
  { id: "settings-behavior",         view: "settings",  tab: "Behavior" },
  { id: "settings-connections",      view: "settings",  tab: "Connections" },
  { id: "founder",                   view: "founder",   tab: null },
];

const THEMES = ["vance", "night", "library", "garden", "studio", "flower", "cosmic", "warm", "ocean", "dark"];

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

function buildSupabaseSession() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: "demo-access-token",
    refresh_token: "demo-refresh-token",
    expires_at: now + 60 * 60 * 24 * 30,
    expires_in: 60 * 60 * 24 * 30,
    token_type: "bearer",
    provider_token: null,
    provider_refresh_token: null,
    user: {
      id: "00000000-0000-0000-0000-000000000001",
      aud: "authenticated",
      role: "authenticated",
      email: FOUNDER_EMAIL,
      email_confirmed_at: new Date().toISOString(),
      phone: "",
      confirmed_at: new Date().toISOString(),
      last_sign_in_at: new Date().toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: { name: "Demo Founder" },
      identities: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  };
}

async function injectAuth(page) {
  const session = buildSupabaseSession();
  await page.evaluate(
    ({ supaKey, session, email }) => {
      try { localStorage.setItem(supaKey, JSON.stringify(session)); } catch {}
      try {
        localStorage.setItem(
          "ghost:auth:session",
          JSON.stringify({ user: { email }, access_token: "demo" })
        );
      } catch {}
      try { localStorage.setItem("ghost_onboarding_v2", "completed"); } catch {}
    },
    { supaKey: SUPABASE_AUTH_KEY, session, email: FOUNDER_EMAIL }
  );
}

async function setTheme(page, themeId) {
  await page.evaluate((id) => {
    try { localStorage.setItem("vance:active-theme-id", id); } catch {}
  }, themeId);
}

async function setView(page, view) {
  await page.evaluate((v) => {
    try { localStorage.setItem("ghost:last_view", v); } catch {}
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: v } }));
  }, view);
}

async function clickTabByText(page, label) {
  await page.evaluate((txt) => {
    const btns = Array.from(document.querySelectorAll("button"));
    const match = btns.find((b) => (b.textContent || "").trim() === txt);
    if (match) match.click();
  }, label);
}

async function safeGoto(page, url) {
  try {
    await page.goto(url, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
  } catch {
    // Continue — partial loads are OK for screenshots.
  }
}

async function captureSurface(page, surface, outdir, index) {
  const num = String(index).padStart(2, "0");
  const filename = `${outdir}/${num}-${surface.id}.png`;
  await setView(page, surface.view);
  await page.waitForTimeout(RENDER_WAIT);
  if (surface.tab) {
    await clickTabByText(page, surface.tab);
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: filename, fullPage: false, timeout: NAV_TIMEOUT });
  return filename;
}

async function captureTheme(page, themeId, outdir, index) {
  const num = String(index).padStart(2, "0");
  const filename = `${outdir}/theme-${num}-${themeId}.png`;
  await setTheme(page, themeId);
  await safeGoto(page, BASE);
  await page.waitForTimeout(RENDER_WAIT);
  await setView(page, "home");
  await page.waitForTimeout(400);
  await page.screenshot({ path: filename, fullPage: false, timeout: NAV_TIMEOUT });
  return filename;
}

async function main() {
  const reachable = await checkServer();
  if (!reachable) {
    console.error("Start npm run dev first");
    process.exit(1);
  }

  if (!existsSync(OUT)) await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const page = await ctx.newPage();

  page.setDefaultTimeout(NAV_TIMEOUT);
  page.setDefaultNavigationTimeout(NAV_TIMEOUT);

  const saved = [];

  // Initial load + auth bypass.
  await safeGoto(page, BASE);
  await injectAuth(page);
  await safeGoto(page, BASE);
  await page.waitForTimeout(RENDER_WAIT);

  // Capture primary surfaces.
  for (let i = 0; i < SURFACES.length; i++) {
    try {
      const path = await captureSurface(page, SURFACES[i], OUT, i + 1);
      saved.push(path);
      console.log("captured", path);
    } catch (err) {
      console.error("FAIL", SURFACES[i].id, String(err).slice(0, 160));
    }
  }

  // Capture home in each theme.
  for (let i = 0; i < THEMES.length; i++) {
    try {
      const path = await captureTheme(page, THEMES[i], OUT, i + 1);
      saved.push(path);
      console.log("captured", path);
    } catch (err) {
      console.error("FAIL", `theme-${THEMES[i]}`, String(err).slice(0, 160));
    }
  }

  await ctx.close();
  await browser.close();

  console.log(`\n${saved.length} screenshots saved to ${OUT}/`);
  for (const f of saved) console.log("  ", f);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
