// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

// Measure actual Inter glyphs and rotated labels once, off-screen at build
// time. The client only needs four numbers per level to fit an entire sheet.
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const folder = "dist/zones/";
const read = async (name) => JSON.parse(await readFile(folder + name, "utf8"));
const font = await readFile("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(
    `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font.toString("base64")});font-weight:100 900}body{margin:0}</style><main></main>`
  );
  await page.evaluate(() => document.fonts.load("600 13px Inter").then(() => true));
  for (const zone of await read("index.json")) {
    const name = zone.id + "-index.json";
    const index = await read(name);
    if (index.schematic) {
      const paper = JSON.parse(await readFile("public/zones/" + zone.paper, "utf8"));
      // Repeat Diagram.background's paint order. Water covered by an
      // island is land. Convert world units back to authored paper units
      // before testing every station, including those hidden at this zoom.
      const submerged = await page.evaluate(
        ({ paper, stops }) => {
          const ctx = document.createElement("canvas").getContext("2d");
          const water = paper.coast.map((p) => new Path2D(p)),
            land = paper.islands.map((p) => new Path2D(p));
          return stops
            .filter(({ xy: [x, y] }) => {
              const hit = (p) => ctx.isPointInPath(p, x * 1000, y * 1000);
              return water.some(hit) && !land.some(hit);
            })
            .map((s) => s.name);
        },
        { paper, stops: index.schematic.rail.stations }
      );
      if (submerged.length) throw Error("Schematic stations over water — " + submerged.join(", "));
      console.log("Checked", index.schematic.rail.stations.length, "station anchors against the schematic coast.");
    }
    for (const mode of ["schematic", "geographic"]) {
      const meta = index[mode];
      if (!meta) continue;
      meta.fitting = {};
      const pts = meta.rail.routes.flatMap((r) => r.paths.flat()).concat(meta.rail.stations.map((s) => s.xy));
      // The geographic outline can extend past the last stop in any direction.
      // Include its projected bounds even when the coastline paths are omitted.
      const [left, top, right, bottom] = meta.limit;
      const xs = [left, right, ...pts.map((p) => p[0])],
        ys = [top, bottom, ...pts.map((p) => p[1])];
      for (const level of meta.levels) {
        const svg = await readFile(folder + zone.id + "-" + mode + "-" + level + ".svg", "utf8");
        // Preserve text transforms and station symbols, discarding the
        // expensive coastline and track paths. Route bounds below still
        // contribute endpoints even when no marker or label was printed.
        const text = svg.replace(/<path\b[^>]*\/>/g, "").replace(/<use\b[^>]*\/>/g, "");
        const box = await page.evaluate((text) => {
          const stage = document.querySelector("main");
          stage.innerHTML = text;
          const svg = stage.querySelector("svg");
          svg.style.display = "block";
          const rects = [...svg.querySelectorAll("text,[data-st]")].map((t) => t.getBoundingClientRect());
          // Include the whole rounded sheet, so fit cannot crop one side
          // of the water or leave an uneven halo on an asymmetric network.
          const paper = svg.querySelector("#coverage rect");
          if (paper) {
            const { x, y, width, height } = paper.getBBox();
            rects.push(new DOMRect(x, y, width, height));
          }
          const { width, height } = svg.getBoundingClientRect();
          const result = [
            Math.min(...rects.map((r) => r.left)) - width / 2,
            Math.min(...rects.map((r) => r.top)) - height / 2,
            Math.max(...rects.map((r) => r.right)) - width / 2,
            Math.max(...rects.map((r) => r.bottom)) - height / 2
          ];
          stage.replaceChildren();
          return result;
        }, text);
        // Browser measurements are relative to the sheet center in pixels.
        // Store absolute world-space extents for main.ts to fit on any screen.
        const world = box.map((n, i) => meta.center[i % 2] + n / level);
        meta.fitting[level] = [
          Math.min(world[0], ...xs),
          Math.min(world[1], ...ys),
          Math.max(world[2], ...xs),
          Math.max(world[3], ...ys)
        ];
      }
    }
    await writeFile(folder + name, JSON.stringify(index));
  }
} finally {
  await browser.close();
}
