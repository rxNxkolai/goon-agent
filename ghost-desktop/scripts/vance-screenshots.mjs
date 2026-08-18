// Vance v3 — capture primary surfaces in vance + night themes against vite preview.
// Forces unauthenticated state by clearing storage; this means many views fall
// back to their empty/auth states. Best-effort visual snapshots.
import { chromium } from "playwright";
import { mkdir, writeFile } from "fs/promises";
import { existsSync } from "fs";

const BASE = "http://localhost:4173/";
const OUT = "screenshots/sprint-final";
const VIEWPORT = { width: 1440, height: 900 };

const SURFACES = [
  { id: "auth",      name: "Auth / Launch screen",   nav: null },
  { id: "workspace", name: "Workspace",              nav: "workspace" },
  { id: "agents",    name: "Agents (Team tab)",      nav: "agents" },
  { id: "approvals", name: "Approval Center",        nav: "approvals" },
  { id: "skills",    name: "Skills",                 nav: "skills" },
  { id: "tasks",     name: "Tasks (All tab)",        nav: "tasks" },
  { id: "activity",  name: "Activity",               nav: "activity" },
  { id: "settings",  name: "Settings (Personalization)", nav: "settings" },
];

const THEMES = [
  { id: "vance", name: "Vance (default warm off-white)" },
  { id: "night", name: "Night (true dark)" },
];

async function captureSurface(page, theme, surface, outdir) {
  // Set theme + clear auth so we see the same state in both themes.
  await page.evaluate(({ themeId, view }) => {
    try { localStorage.setItem("vance:active-theme-id", themeId); } catch {}
    document.documentElement.setAttribute("data-theme", themeId);
    if (view) {
      try { localStorage.setItem("ghost:last_view", view); } catch {}
      window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view } }));
    }
  }, { themeId: theme.id, view: surface.nav });

  await page.waitForTimeout(800);
  const path = `${outdir}/${theme.id}--${surface.id}.png`;
  await page.screenshot({ path, fullPage: false });
  console.log("captured", path);
}

async function main() {
  if (!existsSync(OUT)) await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const page = await ctx.newPage();

  for (const theme of THEMES) {
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 15000 });
    await page.waitForTimeout(1200);
    for (const surface of SURFACES) {
      try {
        await captureSurface(page, theme, surface, OUT);
      } catch (err) {
        console.error("FAIL", theme.id, surface.id, String(err).slice(0, 200));
      }
    }
  }

  await ctx.close();
  await browser.close();
  // Tiny manifest the report can link.
  const manifest = THEMES.flatMap((t) => SURFACES.map((s) => ({
    theme: t.id, themeName: t.name, surface: s.id, surfaceName: s.name,
    path: `${OUT}/${t.id}--${s.id}.png`,
  })));
  await writeFile(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
  console.log("done");
}

main().catch((e) => { console.error(e); process.exit(1); });
