import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 40_000,
  fullyParallel: true,
  // Each page runs a full game loop, so limit how many run at once.
  workers: 2,
  use: {
    baseURL: "http://localhost:4174",
    viewport: { width: 1280, height: 720 },
    // Uses installed Chrome locally; set PW_CHANNEL="" to use Playwright's Chromium.
    channel: (process.env.PW_CHANNEL ?? "chrome") || undefined
  },
  webServer: {
    command: "npm run preview -- --port 4174 --strictPort",
    url: "http://localhost:4174",
    reuseExistingServer: false
  }
});
