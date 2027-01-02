import { defineConfig } from "@playwright/test";
import path from "node:path";

const E2E_PORT = Number(process.env.FIRSTTAKE_E2E_PORT || 3099);
const E2E_DATA_DIR = process.env.FIRSTTAKE_DATA_DIR || path.resolve(process.cwd(), "tmp", "pw-data");

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    channel: "chrome",
    headless: process.env.PW_HEADED === "1" ? false : true,
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
    trace: "off",
  },
  webServer: {
    command: `node node_modules/next/dist/bin/next start -p ${E2E_PORT} -H 127.0.0.1`,
    url: `http://127.0.0.1:${E2E_PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      ...process.env,
      FIRSTTAKE_DATA_DIR: E2E_DATA_DIR,
    },
  },
});
