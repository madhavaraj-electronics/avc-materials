import { defineConfig } from "@playwright/test";
export default defineConfig({
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 90000,
  use: {
    baseURL: "http://127.0.0.1:3317",
    launchOptions: { executablePath: process.env.CHROME_BIN },
  },
  webServer: {
    command: "npm start -- --hostname 127.0.0.1 --port 3317",
    env: {
      SUPABASE_URL: "",
      SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_SECRET_KEY: "",
      PAYMENTS_ENABLED: "false",
    },
    url: "http://127.0.0.1:3317",
    timeout: 180000,
    reuseExistingServer: false,
  },
});
