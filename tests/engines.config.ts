// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { defineConfig, devices } from "@playwright/test";

// Keep these tests independent of the Chromium-only V8 coverage fixture.
// A separate port and output directory keep the two reports independent.
const remote = process.env.RAILMAP_URL;
const baseURL = remote || "http://127.0.0.1:4191";
export default defineConfig({
  testDir: ".",
  testMatch: ["gestures.engines.ts", "touch.spec.ts"],
  outputDir: "../.local/engines",
  timeout: 45000,
  workers: 1,
  use: { baseURL, viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure" },
  projects: [
    { name: "desktop-chromium", use: { browserName: "chromium" } },
    { name: "desktop-gecko", use: { browserName: "firefox" } },
    { name: "touch-webkit", use: { ...devices["iPhone 16 Pro"], browserName: "webkit" } }
  ],
  webServer: remote
    ? undefined
    : {
        command: "pnpm preview --host 127.0.0.1 --port 4191 --strictPort --bypass-lock",
        cwd: process.cwd(),
        url: baseURL
      },
  reporter: "list"
});
