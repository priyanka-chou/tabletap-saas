import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright end-to-end configuration for TableTap frontend.
 *
 * Tests run against the local development frontend at http://localhost:5173.
 * The frontend and backend dev servers must be started separately before
 * running this suite (see package.json scripts).
 */
export default defineConfig({
  testDir: "./e2e",
  snapshotDir: "./e2e/snapshots",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",

  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
