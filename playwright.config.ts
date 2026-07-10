/**
 * playwright.config.ts
 *
 * Playwright configuration for browser-native integration tests.
 *
 * These tests validate the real browser image decode pipeline and run the
 * CoreEngine with browser-decoded pixels.  They are intentionally separate
 * from the Vitest suite, which runs headlessly in Node.
 *
 * Run with:
 *   npx playwright test
 *
 * Or with explicit reporter:
 *   npx playwright test --reporter=list
 */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./playwright",
  testMatch: "**/*.test.ts",
  /* Run tests in files in parallel */
  fullyParallel: false,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 1 : 0,
  /* Reporter */
  reporter: "list",
  use: {
    headless: true,
    /* Base URL for page.goto() */
    baseURL: "about:blank",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
