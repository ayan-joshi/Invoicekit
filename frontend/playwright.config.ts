import { defineConfig, devices } from "@playwright/test";

/** Needs a production build (npm run build) and the API: see README. */
const python = process.env.PYTHON ?? "python";
const channel = process.env.PW_CHANNEL;

export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  fullyParallel: true,
  workers: 2,
  reporter: "list",
  use: { baseURL: "http://localhost:3100", channel, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel }, testMatch: /mobile/ },
  ],
  webServer: [
    { command: "npx next start -p 3100", url: "http://localhost:3100", reuseExistingServer: true },
    { command: `"${python}" -m uvicorn main:app --port 8000`, cwd: "../backend", url: "http://localhost:8000/health", reuseExistingServer: true, env: { ALLOWED_ORIGINS: "http://localhost:3100" } },
  ],
});
