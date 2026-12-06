import { defineConfig } from "@playwright/test";

const baseUrl = process.env.BASE_URL ?? "http://localhost:4173";
const externalServer = Boolean(process.env.BASE_URL);

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "tests/e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 1,
  reporter: "list",
  use: {
    baseURL: baseUrl,
    trace: "on-first-retry",
  },
  webServer: externalServer
    ? undefined
    : {
        command: "bun run start",
        url: baseUrl,
        timeout: 180_000,
        reuseExistingServer: !process.env.CI,
        env: { PORT: "4173" },
      },
});
