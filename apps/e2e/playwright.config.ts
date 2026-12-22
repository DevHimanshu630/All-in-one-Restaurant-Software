import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests through the real web app and API, against a real database.
 * They start their own copy of both on ports 3100 and 4100, built into their
 * own folders, so a development server on 3000 and 4000 is left alone.
 */
const API_PORT = 4100;
const WEB_PORT = 3100;
export const API_URL = `http://localhost:${API_PORT}/api/v1`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./support/global-setup.ts",
  // One restaurant is shared by the tests, so they run one after another.
  workers: 1,
  fullyParallel: false,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: ci ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: WEB_URL,
    // What a failed test leaves behind to look at.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Video needs Playwright's own browser download, which CI has.
    video: ci ? "retain-on-failure" : "off",
    // On a developer machine the installed Chrome is used: PW_CHANNEL=chrome.
    channel: process.env.PW_CHANNEL || undefined,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined }, grepInvert: /@phone/ },
    // The counter tablet and the waiter's phone are Android Chrome.
    { name: "phone", use: { ...devices["Pixel 7"], channel: process.env.PW_CHANNEL || undefined }, grep: /@phone/ },
  ],
  webServer: [
    {
      name: "api",
      cwd: "../api",
      command: "npx tsc -p tsconfig.build.json --outDir dist-e2e --incremental false && node dist-e2e/main.js",
      url: `${API_URL}/health`,
      timeout: 180_000,
      reuseExistingServer: !ci,
      env: {
        // Not "production": the session cookie would then need HTTPS.
        NODE_ENV: "development",
        PORT: String(API_PORT),
        CORS_ORIGINS: WEB_URL,
        // Emails stay in memory; nothing is sent.
        SMTP_URL: "",
        // The tests sign in many times from one address.
        RATE_LIMIT: "off",
      },
    },
    {
      name: "web",
      cwd: "../web",
      command: `npx next build && npx next start -p ${WEB_PORT}`,
      url: `${WEB_URL}/login`,
      timeout: 300_000,
      reuseExistingServer: !ci,
      env: { NODE_ENV: "production", NEXT_PUBLIC_API_URL: `http://localhost:${API_PORT}`, NEXT_DIST_DIR: ".next-e2e" },
    },
  ],
});
