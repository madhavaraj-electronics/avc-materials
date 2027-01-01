import { defineConfig } from "@playwright/test";
export default defineConfig({
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 90000,
  use: {
    baseURL: "http://localhost:3000",
    launchOptions: { executablePath: process.env.CHROME_BIN },
  },
  webServer: {
    command: "npm start",
    url: "http://localhost:3000",
    timeout: 180000,
    reuseExistingServer: !process.env.CI,
  },
});
