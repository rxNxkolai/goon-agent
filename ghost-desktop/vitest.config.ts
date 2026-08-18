import { defineConfig } from "vitest/config";

// Pure-logic units only (node env). Components are verified via build + Playwright.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Real test files arrive in later tasks; the suite must not fail at interim checkpoints.
    passWithNoTests: true,
  },
});
