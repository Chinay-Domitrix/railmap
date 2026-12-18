// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Build isolated fixtures with the same source maps as the release code.
 * Keep the extra zone out of dist/ and the production registry. Playwright
 * serves this bundle only to the regional navigation test.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";

const registry = resolve("public/zones/index.json");
const [ny, dc] = JSON.parse(await readFile(registry, "utf8"));
const coast = { ...ny, id: "coast", name: "Sample Coast" };
delete coast.anchorCity;
delete coast.mobileCenter;
delete coast.diagram;
delete coast.paper;

await Promise.all([
  build({
    publicDir: false,
    build: { ssr: "tests/geometry.mjs", outDir: ".generated/compiler" }
  }),
  build({
    publicDir: false,
    base: "/regions/",
    build: { outDir: ".generated/regions" },
    plugins: [
      {
        name: "sample-coast",
        enforce: "pre",
        load(id) {
          if (id === registry) return JSON.stringify([ny, coast, dc]);
        }
      }
    ]
  })
]);
