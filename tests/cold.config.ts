// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { defineConfig } from "@playwright/test";
import local from "../playwright.config";

// Keep elapsed-time assertions out of the parallel coverage suite. Only
// an explicit live benchmark should read the private check credential.
const config = process.env.RAILMAP_LIVE === "1" ? (await import("./live.config")).default : local;
export default defineConfig({
  ...config,
  testDir: ".",
  testMatch: "cold-start.bench.ts",
  workers: 1,
  retries: 0
});
