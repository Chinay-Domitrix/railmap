// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Check the actual SVG output in Chromium, independently of the layout grid. */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Catalog } from "../src/viewer";
import type { Paper } from "../src/diagram";

const read = (path: string) => readFileSync(path, "utf8");
const catalog: Catalog = JSON.parse(read("dist/zones/ny-index.json"));
const inter = readFileSync("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2").toString(
  "base64"
);

/**
 * The last map is tens of thousands of pixels wide. Repaint only the obstacles
 * near each name into a canvas the size of its type box. The inverse screen
 * matrix makes this work for angled branch names and rotated station capsules.
 * Use the font's inner line box, excluding a pixel of leading at top and bottom.
 */
function inspectSheet(markup: string) {
  document.querySelector("main")!.innerHTML = markup;
  const svg = document.querySelector("svg")!;
  const art = svg.querySelector("#targets")!.previousElementSibling!;
  const rails = [...art.querySelectorAll<SVGPathElement>('path:not([stroke="white"])')];
  const labels = [...svg.querySelectorAll<SVGTextElement>("text")];
  const markers = [...svg.querySelectorAll<SVGGeometryElement>("g[data-st] > g > :first-child")];
  const targets = [...svg.querySelectorAll<SVGPathElement>("#targets path")];
  const serviceIDs = new Set<string>();
  let narrowest = Infinity;
  for (const [i, target] of targets.entries()) {
    for (const id of target.dataset.services!.split(" ")) serviceIDs.add(id);
    if (target.hasAttribute("data-corridor") && target.dataset.net !== "subway") {
      narrowest = Math.min(narrowest, Number(rails[i].getAttribute("stroke-width")));
    }
  }

  const obstacles = [...rails, ...markers, ...labels].map((node) => ({
    node,
    rect: node.getBoundingClientRect(),
    matrix: node.getScreenCTM()!,
    box: node.getBBox(),
    path: node instanceof SVGPathElement ? new Path2D(node.getAttribute("d")!) : undefined,
    width: parseFloat(getComputedStyle(node).strokeWidth)
  }));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const collisions: string[] = [];
  for (const { node, rect, box, matrix } of obstacles) {
    if (!(node instanceof SVGTextElement) || !node.hasAttribute("data-st")) continue;
    canvas.width = Math.floor(box.width);
    canvas.height = Math.floor(box.height - 2);
    const local = new DOMMatrix().translate(-box.x, -box.y - 1).multiply(matrix.inverse());
    for (const other of obstacles) {
      const bounds = other.rect;
      if (
        other.node === node ||
        bounds.left > rect.right + 4 ||
        bounds.top > rect.bottom + 4 ||
        bounds.right < rect.left - 4 ||
        bounds.bottom < rect.top - 4
      )
        continue;
      ctx.setTransform(local.multiply(other.matrix));
      if (other.path) {
        ctx.lineWidth = other.width;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke(other.path);
      } else {
        const { x, y, width, height } = other.box;
        ctx.fillRect(x, y, width, height);
      }
    }
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    if (pixels.some((alpha, i) => i % 4 === 3 && alpha > 100)) collisions.push(node.textContent!);
  }

  const clip = svg.querySelector<SVGRectElement>("#coverage rect")?.getBBox();
  const sheet = svg.viewBox.baseVal;
  return {
    collisions,
    narrowest,
    services: [...serviceIDs].sort(),
    railCount: rails.length,
    targets: targets.length,
    imbalance: clip && [2 * clip.x + clip.width - sheet.width, 2 * clip.y + clip.height - sheet.height],
    leaked: [...svg.querySelectorAll('[fill="#c5e6f0"]')].some(
      (item) => !item.closest('#paper[clip-path="url(#coverage)"]')
    ),
    count: labels.length
  };
}

for (const mode of ["schematic", "geographic"] as const) {
  test(mode + " names clear markers, text and painted tracks on every sheet", async ({ page }) => {
    const projection = catalog[mode]!;
    await page.setContent(
      `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${inter});font-weight:100 900}body{margin:0}svg{display:block}</style><main></main>`
    );
    await page.evaluate(() => document.fonts.load("570 12px Inter").then(() => true));
    for (const level of projection.levels) {
      const file = "ny-" + mode + "-" + level;
      const audit = await page.evaluate(inspectSheet, read("dist/zones/" + file + ".svg"));
      expect(audit.railCount, file).toBe(audit.targets);
      expect(audit.services, file).toEqual(projection.rail.routes.map((route) => route.id).sort());
      expect(audit.narrowest, file).toBeGreaterThanOrEqual(2.5);
      expect(audit.count, file).toBeGreaterThan(25);
      expect.soft(audit.collisions, file).toEqual([]);
      if (mode === "schematic") {
        expect(audit.leaked, file).toBe(false);
        for (const error of audit.imbalance!) expect(Math.abs(error), file).toBeLessThan(0.01);
      }
    }
  });
}

test("the schematic rivers reach the sea and the five drawn islands stay separate", async ({ page }) => {
  const paper: Paper = JSON.parse(read("public/zones/ny-paper.json"));
  const result = await page.evaluate(({ coast, islands }) => {
    // Rasterize the actual paths in diagram units. A few individual water
    // samples would miss an accidental land bridge between two of them.
    const canvas = document.createElement("canvas");
    const width = (canvas.width = 1900);
    const height = (canvas.height = 1100);
    const ctx = canvas.getContext("2d")!;
    for (const path of coast) ctx.fill(new Path2D(path));
    ctx.globalCompositeOperation = "destination-out";
    for (const path of islands) ctx.fill(new Path2D(path));
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const cells = new Uint8Array(width * height);
    for (let i = 0; i < cells.length; i++) cells[i] = rgba[i * 4 + 3] > 127 ? 1 : 0;
    const queue = new Int32Array(cells.length);
    function fill(x: number, y: number, from: number, to: number) {
      const seed = y * width + x;
      if (cells[seed] !== from) return false;
      let count = 0;
      function visit(index: number) {
        if (cells[index] !== from) return;
        cells[index] = to;
        queue[count++] = index;
      }
      visit(seed);
      for (let cursor = 0; cursor < count; cursor++) {
        const cell = queue[cursor];
        if (cell % width) visit(cell - 1);
        if (cell % width < width - 1) visit(cell + 1);
        visit(cell - width);
        visit(cell + width);
      }
      return true;
    }
    const waterways: Record<string, number[]> = {
      Hudson: [666, 214],
      SpuytenDuyvil: [752, 356],
      Harlem: [790, 426],
      HellGate: [828, 475],
      EastRiver: [837, 596],
      Battery: [800, 704],
      ThrogsNeck: [932, 420],
      Sound: [1001, 331],
      easternSound: [1700, 285],
      ArthurKill: [530, 856],
      RaritanBay: [631, 961],
      KillVanKull: [650, 767],
      JamaicaBay: [916, 847],
      NewarkBay: [505, 704],
      Narrows: [740, 860]
    };
    fill(710, 760, 1, 2);
    const disconnected = Object.entries(waterways)
      .filter(([, [x, y]]) => cells[y * width + x] !== 2)
      .map(([key]) => key);
    const land = [
      [400, 600],
      [850, 360],
      [650, 850],
      [756, 560],
      [900, 590],
      [843, 510],
      [953, 801]
    ];
    const separate = land.map(([x, y], i) => fill(x, y, 0, i + 3));
    return { disconnected, separate };
  }, paper);
  expect(result.disconnected).toEqual([]);
  expect(result.separate).toEqual([true, true, true, true, true, true, true]);
});

test("fit and minimum zoom center the paper with the panel collapsed", async ({ page }) => {
  await page.goto("/");
  await page.locator("#map[data-ready] > svg").waitFor();
  if (await page.locator("#layerBody").isVisible()) await page.locator("#layers").click();
  await page.locator("#fit").click();
  for (const step of ["fit", "minimum"]) {
    if (step === "minimum") {
      for (let i = 0; i < 8; i++) await page.keyboard.press("-");
      await expect(page.locator("#out")).toBeDisabled();
    }
    await expect
      .poll(
        () =>
          page.locator("#map > svg").evaluate((node: SVGSVGElement) => {
            const { x, y, width, height } = node.querySelector<SVGRectElement>("#coverage rect")!.getBBox();
            const view = node.viewBox.baseVal;
            // The mask and viewBox use the same coordinates even across level swaps.
            const dx = ((2 * x + width - 2 * view.x - view.width) * node.clientWidth) / view.width;
            const dy = ((2 * y + height - 2 * view.y - view.height) * node.clientHeight) / view.height;
            return Math.max(Math.abs(dx), Math.abs(dy));
          }),
        { message: step + " margin imbalance in CSS pixels" }
      )
      .toBeLessThan(1);
  }
});
