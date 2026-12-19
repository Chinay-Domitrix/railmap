// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Time the same five files on an authenticated Static Assets and R2 preview.
 * A batch ends after all five bodies have arrived and passed JSON parsing.
 * Rotate the order each round. Keep round zero as a separate warm-up. */
import { chromium } from "@playwright/test";
import { credentials } from "./benchmark-host.mjs";

async function batch({ source, round }) {
  performance.clearResourceTimings();
  const start = performance.now();
  const lengths = await Promise.all(
    ["base", 676, 677, 715, 716].map(async (part) => {
      const response = await fetch("/" + source + "/" + part + ".json", { cache: "no-store" });
      if (!response.ok) throw Error(source + " HTTP " + response.status);
      const bytes = await response.arrayBuffer();
      const fragment = JSON.parse(new TextDecoder().decode(bytes));
      if (fragment.name !== "ny-geographic-11800-" + part) throw Error("Wrong fragment " + part);
      return bytes.byteLength;
    })
  );
  const ms = performance.now() - start;
  const resources = performance.getEntriesByType("resource").filter((r) => r.initiatorType === "fetch");
  return {
    source,
    round,
    ms,
    lengths,
    bytes: resources.reduce((sum, file) => sum + file.encodedBodySize, 0),
    ttfb: resources.map((file) => file.responseStart - file.startTime)
  };
}

const httpCredentials = credentials("stage");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ httpCredentials });
  const initial = await page.goto(httpCredentials.origin + "/sample/676.json");
  if (!initial.ok()) throw Error("Preview HTTP " + initial.status());
  const sources = ["sample", "object", "range"];
  for (let round = 0; round <= 10; round++) {
    for (let i = 0; i < sources.length; i++) {
      const source = sources[(round + i) % sources.length];
      console.log(JSON.stringify(await page.evaluate(batch, { source, round })));
    }
  }
} finally {
  await browser.close();
}
