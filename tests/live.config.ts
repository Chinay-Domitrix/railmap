// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Opt in explicitly. The normal test suite and arbitrary RAILMAP_URL targets
 * never read the local service credential. Chromium challenges only this origin.
 */
import { defineConfig } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import local from "../playwright.config";

const origin = "https://railmap-checks.chinay.workers.dev";
const { RAILMAP_CHECK_PASSWORD: password } = parseEnv(readFileSync(".local/checks/.env", "utf8"));
if (!password) throw new Error("Railmap check credential is missing");

export default defineConfig({
  ...local,
  testDir: ".",
  webServer: undefined,
  use: {
    ...local.use,
    baseURL: origin,
    httpCredentials: { origin, username: "railmap", password }
  }
});
