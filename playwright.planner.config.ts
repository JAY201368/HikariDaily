import { defineConfig } from "@playwright/test";
import base from "./playwright.config";
// NextURL canonicalizes loopback hosts to localhost before same-origin validation.
// Keep the browser, request Origin and server canonical origin identical.
const origin = "http://localhost:3100";
export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: origin },
  webServer: {
    command: "pnpm dev --hostname 127.0.0.1 --port 3100",
    env: { HIKARI_E2E_DIST: "1", HIKARI_APP_ORIGIN: origin },
    url: `${origin}/planner`,
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: "SIGINT", timeout: 10_000 },
  },
});
