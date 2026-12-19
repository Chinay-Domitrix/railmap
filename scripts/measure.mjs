// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

// Measure actual Inter glyphs and rotated labels once, off-screen at build
// time. The client only needs four numbers per level to fit an entire sheet.
import { Atlas } from "./atlas.mjs";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import cardViews from "./regions.json" with { type: "json" };
import { project, screen } from "../src/geo.ts";

const night = await readFile(new URL("../src/dark-map.css", import.meta.url), "utf8");
const folder = "dist/zones/";
const read = async (name) => JSON.parse(await readFile(folder + name, "utf8"));
const font = await readFile("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
// The zone menu needs only the framing numbers to request the correct level
// before the station catalog arrives. Artwork stays in separate, on-demand files.
const landings = {};

/** Cover the geographic landing cameras without encoding the entire coastline
 * at poster resolution. Schematic views can show the entire printed sheet. */
function previewBounds(zone, mode, meta) {
  if (mode === "schematic") return { center: meta.center, size: meta.extent };
  const [x, y] = project(zone.center);
  const [u, v] = project(zone.mobileCenter ?? zone.center);
  return {
    center: [(x + u) / 2, (y + v) / 2],
    size: [zone.width + Math.abs(u - x), zone.width + Math.abs(v - y)]
  };
}

/** Rasterize the same labeled SVG the viewer will mount. The preview uses
 * world coordinates so its tracks stay still when the interactive SVG arrives. */
async function savePreview(page, id, svg, meta, level, bounds) {
  const [width, height] = meta.extent.map((n) => Math.ceil(n * level));
  const [cx, cy] = screen({ center: meta.center, scale: level, width, height }, bounds.center);
  const [w, h] = bounds.size.map((n) => n * level);
  const factor = Math.min(1, 1440 / Math.max(w, h));
  const source = svg
    .replace(/viewBox="[^"]+"/, `viewBox="${cx - w / 2} ${cy - h / 2} ${w} ${h}"`)
    .replace(/width="[^"]+" height="[^"]+"/, `width="${Math.ceil(w * factor)}" height="${Math.ceil(h * factor)}"`)
    .replace(
      ">",
      `><style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font.toString("base64")}) format("woff2");font-weight:100 900}</style>`
    );
  await rasterize(page, id, source);
}

/** A card is a close crop of the printed network. Hide labels and their
 * leaders at thumbnail size. Leave the track and station geometry intact. */
async function saveCard(page, zone, mode, svg, meta, level, view) {
  const focus =
    mode === "schematic"
      ? (view.schematic ?? meta.focus)
      : project(view.geographic ?? zone.mobileCenter ?? zone.center);
  const [width, height] = meta.extent.map((n) => Math.ceil(n * level));
  const [x, y] = screen({ center: meta.center, scale: level, width, height }, focus);
  const source = svg
    .replace(/viewBox="[^"]+"/, `viewBox="${x - 265} ${y - 111.3} 530 222.6"`)
    .replace(/width="[^"]+" height="[^"]+"/, 'width="800" height="336"')
    .replace(">", "><style>text,[data-label],[data-context],#targets{display:none}</style>");
  await rasterize(page, `${zone.id}-${mode}-card`, source);
}

/**
 * The muted paper around the network has no labels, hit targets or sharp
 * edges. Paint its blur once at build time. Keep the complete vector effects
 * in the source SVG for previews, print and current-view downloads.
 */
async function saveMargin(page, id, svg) {
  const margin = await page.evaluate((markup) => {
    const sheet = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
    const backdrop = sheet.querySelector("g[mask], rect[filter]");
    if (!backdrop) return;
    // At close zoom the mask also paints an opaque interior. The viewer
    // draws that coastline separately at native resolution.
    sheet.querySelector("mask > g")?.remove();
    sheet.replaceChildren(sheet.querySelector("defs"), backdrop);
    const { width, height } = sheet.viewBox.baseVal;
    const factor = Math.min(1, 1024 / Math.max(width, height));
    sheet.setAttribute("width", Math.ceil(width * factor));
    sheet.setAttribute("height", Math.ceil(height * factor));
    sheet.setAttribute("preserveAspectRatio", "none");
    return sheet.outerHTML.replace(">", "><style></style>");
  }, svg);
  if (margin) await rasterize(page, id + "-margin", margin);
}

async function rasterize(page, id, source) {
  // Rasterize both palettes here. A switch downloads just the active one.
  for (const dark of [false, true]) {
    const drawing = dark
      ? source.replace("<svg ", '<svg data-theme="dark" ').replace("<style>", "<style>" + night)
      : source;
    const webp = await page.evaluate(
      async ({ base64, background }) => {
        const image = new Image();
        image.src = "data:image/svg+xml;base64," + base64;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d");
        context.fillStyle = background;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0);
        return canvas.toDataURL("image/webp", 0.85).split(",")[1];
      },
      { base64: Buffer.from(drawing).toString("base64"), background: dark ? "#0b121d" : "#e9eef1" }
    );
    await writeFile(folder + id + (dark ? "-dark" : "") + ".webp", Buffer.from(webp, "base64"));
  }
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(
    `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font.toString("base64")});font-weight:100 900}body{margin:0}</style><main></main>`
  );
  await page.evaluate(() => document.fonts.load("600 13px Inter").then(() => true));
  for (const zone of await read("index.json")) {
    const name = zone.id + "-index.json";
    const atlas = new Atlas(zone.id);
    const entry = (landings[zone.id] = {});
    const index = await read(name);
    index.drawings = {};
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
      const bounds = previewBounds(zone, mode, meta);
      entry[mode] = { ...bounds, levels: meta.levels };
      if (mode === "schematic") Object.assign(entry[mode], { fitting: meta.fitting, focus: meta.focus });
      const pts = meta.rail.routes.flatMap((r) => r.paths.flat()).concat(meta.rail.stations.map((s) => s.xy));
      // The geographic outline can extend past the last stop in any direction.
      // Include its projected bounds even when the coastline paths are omitted.
      const [left, top, right, bottom] = meta.limit;
      const xs = [left, right, ...pts.map((p) => p[0])],
        ys = [top, bottom, ...pts.map((p) => p[1])];
      const view = cardViews[zone.id] ?? {};
      const cardLevel = mode === "schematic" ? (view.level ?? 1030) : 4400;
      for (const level of meta.levels) {
        const id = [zone.id, mode, level].join("-");
        const svg = await readFile(folder + id + ".svg", "utf8");
        // Keep the fingerprints in the on-demand catalog. An exact match lets
        // the native sanitizer consume the compiled body without an XML round trip.
        index.drawings[id] = createHash("sha256").update(svg).digest("base64");
        await atlas.drawing(page, mode, level, svg, meta);
        await saveMargin(page, id, svg);
        await savePreview(page, id, svg, meta, level, bounds);
        if (level === cardLevel) await saveCard(page, zone, mode, svg, meta, level, view);
        // Preserve text transforms and station symbols, discarding the
        // expensive coastline and track paths. Route bounds below still
        // contribute endpoints even when no marker or label was printed.
        const text = svg.replace(/<path\b[^>]*\/>/g, "");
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
      entry[mode].tiled = Object.keys(meta.tiles ?? {}).map(Number);
    }
    await atlas.publish(index, entry);
    // Reference sheets remain usable by older /zones/ clients and by the
    // standalone viewer. Only the immutable index has spatial fragments.
    for (const meta of [index.geographic, index.schematic]) if (meta) delete meta.tiles;
    await writeFile(folder + name, JSON.stringify(index));
  }
  // Store only camera hints in the HTML. The catalog remains
  // authoritative for all service, search, and zoom operations.

  const hints = JSON.stringify(landings).replaceAll("<", "\\u003c");
  for (const id of Object.keys(landings)) {
    const file = "dist/map/" + id + "/index.html";
    const html = await readFile(file, "utf8");
    await writeFile(
      file,
      html
        .replace("<html ", '<html data-revision="' + landings[id].revision + '" ')
        .replace(/(<script id="landings"[^>]*>)[^<]*/, (_, start) => start + hints)
    );
  }
} finally {
  await browser.close();
}
