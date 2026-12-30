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
    // The real server, so online games can be tested too.
    command: "npm start",
    env: { PORT: "4174", MAX_PER_ADDRESS: "50" },
    url: "http://localhost:4174",
    reuseExistingServer: false
  }
});
