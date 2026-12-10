import { defineConfig, devices } from "@playwright/test";
import path from "path";

// Use chromium-1248 that has chrome.exe with ffmpeg
const chromiumPath = path.join(
  process.env.LOCALAPPDATA || "",
  "ms-playwright/chromium-1248/chrome-win64/chrome.exe"
);

export default defineConfig({
  testDir: "./testes",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "html",
  globalSetup: "./testes/global-setup.mjs",
  use: {
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          executablePath: chromiumPath,
          args: ["--headless", "--disable-gpu", "--no-sandbox", "--disable-setuid-sandbox"],
        },
      },
    },
    {
      name: "mobile-chrome",
      use: {
        ...devices["Pixel 5"],
        launchOptions: {
          executablePath: chromiumPath,
          args: ["--headless", "--disable-gpu", "--no-sandbox", "--disable-setuid-sandbox"],
        },
      },
    },
  ],
  webServer: {
    command: "npm run dev",
    port: 5173,
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
  },
});
