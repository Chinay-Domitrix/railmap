// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

// Capture each New York sheet at its native scale, including levels that
// fall outside the desktop viewer's zoom range.
// Usage after a build: pnpm inspect:maps [.local/before | .local/after]
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

// Read only the build output and keep all captures within the local workspace.
const source = "dist/zones";
const runs = [".local/inspection", ".local/before", ".local/after", ".local/coverage"];
const output = runs.find((folder) => folder === (process.argv[2] ?? runs[0]));
if (!output || process.argv.length > 3) {
  throw new Error("Expected one of " + runs.join(", "));
}
const index = JSON.parse(await readFile(source + "/ny-index.json", "utf8"));
const font = await readFile("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  await page.setContent(
    `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font.toString("base64")});font-weight:100 900}body{margin:0;overflow:hidden}svg{display:block}</style><main></main>`
  );
  await page.evaluate(() => document.fonts.load("600 13px Inter").then(() => true));
  for (const mode of ["schematic", "geographic"]) {
    const geo = mode === "geographic";
    const { center, extent, levels } = index[mode];
    for (const scale of levels) {
      const id = mode + "-" + scale;
      const svg = await readFile(source + "/ny-" + id + ".svg", "utf8");
      await page.evaluate((svg) => {
        document.querySelector("main").innerHTML = svg;
      }, svg);
      /**
       * Capture a crop at one CSS pixel per native sheet pixel. point uses the
       * current projection's world coordinates, including Mercator Y for geographic
       * views. Change the viewBox and viewport together to avoid resampling.
       */
      async function capture(name, point, width = 780, height = 480) {
        const [x, y] = point.map((p, i) => (p - center[i]) * scale + Math.ceil(extent[i] * scale) / 2);
        await page.evaluate(
          ({ x, y, width, height }) => {
            const root = document.querySelector("svg");
            root.setAttribute("width", width);
            root.setAttribute("height", height);
            root.setAttribute("viewBox", [x - width / 2, y - height / 2, width, height].join(" "));
          },
          { x, y, width, height }
        );
        await page.screenshot({ path: output + "/" + id + name + ".png", clip: { x: 0, y: 0, width, height } });
      }
      const overview = scale <= 390;
      await capture(
        "",
        overview ? center : geo ? [-73.988, -44.691] : [0.79, 0.568],
        scale >= 2700 ? 950 : 780,
        scale >= 2700 ? 600 : 480
      );
      if (scale >= 1650) {
        await capture("-lower", geo ? [-74.003, -44.65] : [0.786, 0.671]);
        await capture("-uptown", geo ? [-73.95, -44.771] : [0.79, 0.439]);
        await capture("-queens", geo ? [-73.82, -44.637] : [1.027, 0.6]);
        await capture("-jersey", geo ? [-74.095, -44.704] : [0.551, 0.579]);
        if (!geo && scale <= 2700) {
          await capture("-harbor", [0.658, 0.825], 940, 600);
          await capture("-rivers", [0.803, 0.437], 940, 600);
        }
      }
      console.log(id);
    }
  }
} finally {
  await browser.close();
}
