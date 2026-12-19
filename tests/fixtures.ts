// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { test as base } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

export { expect, type Page } from "@playwright/test";

/** Match a saved view without depending on the order of fragment parameters. */
export function mapURL(region: string, view: string) {
  return (url: URL) => {
    const params = new URLSearchParams(url.hash.slice(1));
    return url.pathname === `/map/${region}/` && !params.has("z") && params.get("view") === view;
  };
}

/**
 * Collect Chromium's V8 ranges for the local browser bundle. Node records
 * the same format for the map compiler. Each test has its own file so retries
 * and concurrent Playwright workers never overwrite another page's counters.
 */
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    if (!process.env.RAILMAP_COVERAGE) return use(page);
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await use(page);
    const result = [];
    for (const { url, functions, scriptId } of await page.coverage.stopJSCoverage()) {
      if (!url.startsWith(baseURL + "/")) continue;
      const path = new URL(url).pathname;
      if (!/^\/(regions\/)?assets\/[\w.-]+\.js$/.test(path)) continue;
      const folder = path.startsWith("/regions/") ? ".generated" : "dist";
      result.push({ url: pathToFileURL(folder + path).href, functions, scriptId });
    }
    await writeFile(`coverage/raw/browser-${randomUUID()}.json`, JSON.stringify({ result }));
  }
});
