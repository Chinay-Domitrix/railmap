// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { defineConfig } from "@playwright/test";
const remote = process.env.RAILMAP_URL;
export default defineConfig({
  testDir: "tests",
  timeout: 45000,
  use: {
    baseURL: remote || "http://127.0.0.1:4189",
    viewport: { width: 1366, height: 840 },
    acceptDownloads: true
  },
  webServer: remote
    ? undefined
    : {
        command: "pnpm preview --host 127.0.0.1 --port 4189 --strictPort --bypass-lock",
        url: "http://127.0.0.1:4189",
        reuseExistingServer: false
      },
  reporter: "list"
});
