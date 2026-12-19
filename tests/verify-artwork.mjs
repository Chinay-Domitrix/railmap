// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Compare the browser's real fragment loader with the original whole sheet.
 * Direct native cameras include levels unreachable at the test window's
 * dimensions. Cross a cell edge near each hub in a second, dark rendering.
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { build, preview } from "vite";
import { chromium } from "@playwright/test";
import { resolve } from "node:path";

const [root = ".", reference = root, only] = process.argv.slice(2);
const output = ".local/stream/audit";
await mkdir(output, { recursive: true });
const html = await readFile(resolve(root, "dist/map/ny/index.html"), "utf8");
const hints = html.match(/<script id="landings"[^>]*>[^<]*<\/script>/)[0];
const night = await readFile("src/dark-map.css", "utf8");
const font = await readFile("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
const bundle = await build({
  configFile: false,
  publicDir: false,
  logLevel: "error",
  build: {
    write: false,
    lib: { entry: "src/viewer.ts", name: "Renderer", formats: ["iife"] },
    rolldownOptions: { output: { codeSplitting: false } }
  }
});
const server = await preview({ root, configFile: false, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
const width = 960,
  height = 600;
const rows = [];
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.route("**/check", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        '<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden}svg{display:block}' +
        night +
        "@font-face{font-family:Inter;src:url(data:font/woff2;base64," +
        font.toString("base64") +
        ");font-weight:100 900}</style>" +
        hints +
        "<main></main>"
    })
  );
  await page.goto(server.resolvedUrls.local[0] + "check");
  await page.addScriptTag({ content: [bundle].flat()[0].output.find((entry) => entry.type === "chunk").code });
  await page.evaluate(() => document.fonts.load("600 13px Inter").then(() => true));
  const registry = JSON.parse(await readFile("public/zones/index.json", "utf8"));
  for (const zone of registry) {
    if (only && !only.split(",").includes(zone.id)) continue;
    const directory = resolve(reference, "dist/zones");
    const catalog = JSON.parse(await readFile(directory + "/" + zone.id + "-index.json", "utf8"));
    await page.evaluate(
      async ({ zone, catalog }) => {
        const revision = JSON.parse(document.getElementById("landings").textContent)[zone.id].revision;
        const current = await (await fetch("/atlas/" + revision + "/zones/" + zone.id + "-index.json")).json();
        window.sheets = {};
        for (const mode of ["schematic", "geographic"]) {
          catalog[mode].tiles = current[mode].tiles;
          window.sheets[mode] = new Renderer.Sheet(zone, catalog, mode);
        }
      },
      { zone, catalog }
    );
    for (const mode of ["schematic", "geographic"]) {
      for (const scale of catalog[mode].levels) {
        const id = [zone.id, mode, scale].join("-");
        const full = await readFile(directory + "/" + id + ".svg", "utf8");
        for (const theme of ["light", "dark"]) {
          const result = await page.evaluate(
            async ({ mode, scale, theme, full, width, height }) => {
              const sheet = window.sheets[mode];
              const { stations } = sheet.data.rail;
              const hub = stations.reduce((a, b) => (a.routes.length >= b.routes.length ? a : b));
              const grid = sheet.projection.tiles?.[scale];
              const native = sheet.dimensions(scale);
              const camera = { scale, width, height, center: [...hub.xy] };
              if (theme === "dark" && grid) {
                // Put a grid boundary between the hub and the center of the crop.
                const x = (hub.xy[0] - native.center[0]) * scale + native.width / 2;
                const edge = Math.round(x / grid.size) * grid.size;
                camera.center[0] += (edge - x) / scale;
              }
              document.documentElement.dataset.theme = theme;
              const request = sheet.drawing(camera);
              const { svg } = await sheet.artwork(request, "");
              const source = new DOMParser().parseFromString(full, "image/svg+xml").documentElement;
              const x = (camera.center[0] - native.center[0]) * scale + (native.width - width) / 2;
              const y = (camera.center[1] - native.center[1]) * scale + (native.height - height) / 2;
              for (const item of [svg, source]) {
                item.setAttribute("viewBox", [x, y, width, height].join(" "));
                item.setAttribute("width", width);
                item.setAttribute("height", height);
              }
              window.candidate = svg;
              document.querySelector("main").replaceChildren(source);
              return {
                tiled: !!grid,
                nodes: svg.querySelectorAll("*").length,
                whole: source.querySelectorAll("*").length
              };
            },
            { mode, scale, full, width, height, theme }
          );
          const expected = await page.screenshot();
          await page.evaluate(() => document.querySelector("main").replaceChildren(window.candidate));
          const actual = await page.screenshot();
          let difference = { changed: 0, maxChannel: 0 };
          if (!expected.equals(actual)) {
            difference = await page.evaluate(
              async (images) => {
                const pixels = await Promise.all(
                  images.map(async (encoded) => {
                    const bitmap = await createImageBitmap(
                      await (await fetch("data:image/png;base64," + encoded)).blob()
                    );
                    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
                    ctx.drawImage(bitmap, 0, 0);
                    return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
                  })
                );
                // A path's offscreen extent can shift Skia's final rounding
                // by one 8-bit step. Report even those pixels individually.
                let changed = 0;
                let maxChannel = 0;
                for (let i = 0; i < pixels[0].length; i += 4) {
                  let difference = 0;
                  for (let j = i; j < i + 4; j++) {
                    difference = Math.max(difference, Math.abs(pixels[0][j] - pixels[1][j]));
                  }
                  if (difference) changed++;
                  maxChannel = Math.max(maxChannel, difference);
                }
                return { changed, maxChannel };
              },
              [expected.toString("base64"), actual.toString("base64")]
            );
          }
          if (difference.changed) await writeFile(output + "/" + id + "-" + theme + "-reference.png", expected);
          await writeFile(output + "/" + id + "-" + theme + ".png", actual);
          rows.push({ id, theme, ...difference, ...result });
        }
      }
    }
    console.log(zone.id, rows.length, "renders", rows.filter((r) => r.changed).length, "differences");
  }
} finally {
  await writeFile(output + "/report.json", JSON.stringify(rows, null, 2));
  await browser.close();
  await server.close();
}
if (rows.some((r) => r.maxChannel > 1 || r.changed > width * height * 0.00001)) {
  throw Error("Inspect differences in " + output);
}
