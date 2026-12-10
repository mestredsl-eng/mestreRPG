import { defineConfig, devices } from "@playwright/test";
import path from "path";

// Configuração de execução controlada no CI.
// O servidor (Vite) já deve estar rodando externamente (ex.: `npm run dev` iniciado antes),
// portanto não há webServer aqui — evita duplicação e travamento na inicialização.
const chromiumPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: "./testes",
  fullyParallel: false,
  forbidOnly: true,
  retries: 1,
  workers: 1,
  reporter: [
    ["list", { printSteps: true }],
    ["html", { open: "never" }],
  ],
  globalSetup: "./testes/global-setup.mjs",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 15 * 1000,
    navigationTimeout: 30 * 1000,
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
});
