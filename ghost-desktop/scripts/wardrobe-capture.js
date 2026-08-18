// scripts/wardrobe-capture.js
// One-off capture for the launch teaser: dresses the Boo into each "job"
// (wardrobe-as-use-cases) and screenshots clean 16:9 frames of the Personalize
// Stage + full view. Run with `npm run dev` already serving on :5173.
import { chromium } from "playwright";
import { mkdir } from "fs/promises";
import { existsSync } from "fs";
import http from "http";

const BASE = process.env.PZ_BASE || "http://localhost:5173";
const OUT = "../../ghost-web/docs/launch/higgsfield-launch/shots";
const VIEWPORT = { width: 1920, height: 1080 };
const NAV_TIMEOUT = 8000;
const RENDER_WAIT = 1500;

const SUPABASE_AUTH_KEY = "sb-dyxzgpxefuyxgustwtul-auth-token";
const FOUNDER_EMAIL = "dev@example.com";

// wardrobe-as-use-cases: each look = a kind of work Vance does.
const LOOKS = [
  { id: "01-hero", label: "hero", theme: "vance", wardrobe: undefined },
  { id: "02-research", label: "research", theme: "library", wardrobe: { worn: "worn-reading-glasses", held: "held-book", fx: "fx-zzz" } },
  { id: "03-find", label: "find", theme: "vance", wardrobe: { held: "held-magnifier", fx: "fx-snoop" } },
  { id: "04-create", label: "create", theme: "studio", wardrobe: { worn: "worn-beret", held: "held-sketchpad", fx: "fx-idea-spark" } },
  { id: "05-upkeep", label: "upkeep", theme: "garden", wardrobe: { worn: "worn-straw-hat", held: "held-watering-can", fx: "fx-watering" } },
  { id: "06-plan", label: "plan", theme: "cosmic", wardrobe: { worn: "worn-space-goggles", held: "held-telescope", fx: "fx-stargazing" } },
];

function checkServer() {
  return new Promise((resolve) => {
    const req = http.request(BASE, { method: "GET", timeout: 2000 }, (res) => { res.resume(); resolve(res.statusCode != null && res.statusCode < 500); });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.end();
  });
}

function buildSupabaseSession() {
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

async function seed(page, look) {
  const identity = { schemaVersion: 1, name: "", personalityId: "vance", tone: "balanced", themeId: look.theme, wardrobe: look.wardrobe };
  await page.evaluate(({ supaKey, session, email, themeKey, theme, idKey, identity }) => {
    try { localStorage.setItem(supaKey, JSON.stringify(session)); } catch {}
    try { localStorage.setItem("ghost:auth:session", JSON.stringify({ user: { email }, access_token: "demo" })); } catch {}
    try { localStorage.setItem("ghost_onboarding_v2", "completed"); } catch {}
    try { localStorage.setItem(themeKey, theme); } catch {}
    try { localStorage.setItem(idKey, JSON.stringify(identity)); } catch {}
    try { localStorage.setItem("ghost:last_view", "personalize"); } catch {}
  }, { supaKey: SUPABASE_AUTH_KEY, session: buildSupabaseSession(), email: FOUNDER_EMAIL, themeKey: "vance:active-theme-id", theme: look.theme, idKey: "vance:identity", identity });
}

async function main() {
  if (!(await checkServer())) { console.error("Start npm run dev first"); process.exit(1); }
  if (!existsSync(OUT)) await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(NAV_TIMEOUT);

  // prime origin so localStorage is writable, seed, then reload into personalize
  await page.goto(BASE, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" }).catch(() => {});

  for (const look of LOOKS) {
    await seed(page, look);
    await page.goto(BASE, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" }).catch(() => {});
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "personalize" } })));
    await page.waitForTimeout(700);
    // open the Wardrobe panel so the customization UI is visible
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll("button")).find((el) => (el.textContent || "").trim() === "Wardrobe");
      if (b) b.click();
    });
    await page.waitForTimeout(RENDER_WAIT);
    // full personalize view (wardrobe panel active)
    await page.screenshot({ path: `${OUT}/${look.id}-full.png`, fullPage: false }).catch((e) => console.error("full FAIL", look.id, String(e).slice(0, 120)));
    // stage band
    const stage = page.locator(".pz-stage").first();
    if (await stage.count()) {
      await stage.screenshot({ path: `${OUT}/${look.id}-stage.png` }).catch((e) => console.error("stage FAIL", look.id, String(e).slice(0, 120)));
    }
    // tight Boo crop (the character)
    const boo = page.locator(".pz-boo-anchor").first();
    if (await boo.count()) {
      await boo.screenshot({ path: `${OUT}/${look.id}-boo.png` }).catch((e) => console.error("boo FAIL", look.id, String(e).slice(0, 120)));
    }
    console.log("captured", look.id, look.label);
  }

  await ctx.close();
  await browser.close();
  console.log(`\nDone -> ${OUT}/`);
}

main().catch((e) => { console.error(e); process.exit(1); });
