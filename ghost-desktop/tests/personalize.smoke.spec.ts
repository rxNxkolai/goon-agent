import { test, expect } from "@playwright/test";

const BASE = "http://localhost:5173";

test("Personalize view loads with stage and panels", async ({ page }) => {
  await page.goto(BASE);
  // Force simple mode + navigate via the app's nav event (no auth needed for the view shell).
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "personalize" } })));
  await expect(page.locator(".pz-root")).toBeVisible();
  // Scope to the section chip row: the Identity panel also renders tone buttons
  // that reuse the .pz-chip class, so count only the chips inside .pz-chips.
  await expect(page.locator(".pz-chips .pz-chip")).toHaveCount(5);

  // Identity panel is default; switch to Themes and back.
  await expect(page.locator(".pz-panel h3", { hasText: "Identity" })).toBeVisible();
  await page.locator(".pz-chips .pz-chip", { hasText: "Themes" }).click();
  await expect(page.locator(".pz-panel h3", { hasText: "Themes" })).toBeVisible();

  // No horizontal overflow.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(2);
});

test("Settings no longer has a Personalization tab", async ({ page }) => {
  await page.goto(BASE);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "settings" } })));
  await expect(page.getByText("Personalization", { exact: true })).toHaveCount(0);
});
