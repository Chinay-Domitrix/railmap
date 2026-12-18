// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Check the actual SVG output in Chromium, independently of the layout grid. */
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import type { Catalog } from "../src/viewer";
import { corridors, geographicCorridors } from "../src/rail-graph";
import { project } from "../src/geo";
import type { Paper } from "../src/diagram";
import type { Rail, ZoneData } from "../src/geo";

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
  const art = svg.querySelector("#targets")?.previousElementSibling;
  const rails = art
    ? [...art.querySelectorAll<SVGPathElement>('path:not([stroke="white"])')]
    : [...svg.querySelectorAll<SVGPathElement>("path[data-route]")];
  const labels = [...svg.querySelectorAll<SVGTextElement>("text")];
  const markers = [...svg.querySelectorAll<SVGGeometryElement>("g[data-st] > :first-child")];
  const targets = [...svg.querySelectorAll<SVGPathElement>("#targets path")];
  const serviceIDs = new Set<string>();
  const pathColors = new Set<string>();
  let narrowest = Infinity;
  for (const [i, target] of targets.entries()) {
    for (const id of target.dataset.services!.split(" ")) serviceIDs.add(id);
    if (target.dataset.net === "path") {
      const color = rails[i].getAttribute("stroke");
      for (const id of target.dataset.services!.split(" ")) pathColors.add(id + "=" + color);
    }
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
    if (!(node instanceof SVGTextElement) || (art && !node.hasAttribute("data-st"))) continue;
    canvas.width = Math.floor(box.width);
    canvas.height = Math.floor(box.height - 2);
    const local = new DOMMatrix().translate(-box.x, -box.y - 1).multiply(matrix.inverse());
    for (const other of obstacles) {
      const bounds = other.rect;
      if (
        other.node === node ||
        // The city panel clips its rails to a nested viewport. The same
        // line can extend underneath a neighboring panel in DOM coordinates.
        (other.path && other.node.ownerSVGElement !== node.ownerSVGElement) ||
        (other.path && node.parentElement!.hasAttribute("data-route")) ||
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
    pathColors: [...pathColors].sort(),
    targetsAligned: targets.every((target, i) => target.getAttribute("d") === rails[i]?.getAttribute("d")),
    railCount: rails.length,
    targets: targets.length,
    imbalance: clip && [2 * clip.x + clip.width - sheet.width, 2 * clip.y + clip.height - sheet.height],
    leaked: [...svg.querySelectorAll('[fill="#c5e6f0"]')].some(
      (item) => !item.closest('#paper[clip-path="url(#coverage)"]')
    ),
    count: labels.length
  };
}

for (const zone of ["ny", "dc"]) {
  const catalog: Catalog = JSON.parse(read(`dist/zones/${zone}-index.json`));
  for (const mode of ["schematic", "geographic"] as const) {
    test(
      zone + " " + mode + " print master includes every full-size station and every service stripe",
      async ({ page }) => {
        const projection = catalog[mode]!;
        const source: Rail = JSON.parse(read("public/zones/" + zone + "-rail.json"));
        source.stations.forEach((s) => (s.xy = project(s.xy)));
        source.routes.forEach((r) => (r.paths = r.paths.map((path) => path.map(project))));
        const edges =
          mode === "schematic"
            ? corridors(JSON.parse(read("public/zones/" + zone + "-diagram.json")))
            : geographicCorridors(source);
        const svg = read("dist/downloads/railmap-" + zone + "-" + mode + ".svg");
        expect(svg).not.toMatch(/<use\b|\bhref=/i);
        expect(svg).toContain(">State border</text>");
        // Each panel has one map stroke and one small sample in its own key.
        expect(svg.match(/<path data-borders=/g)).toHaveLength(mode === "geographic" ? 4 : 2);
        await page.setContent("<style>body{margin:0}svg{display:block}</style><main>" + svg + "</main>");
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        const audit = await page.evaluate(inspectSheet, svg);
        expect(audit.collisions).toEqual([]);
        const result = await page.evaluate((stations) => {
          const root = document.querySelector("svg")!;
          const text = [...root.querySelectorAll<SVGTextElement>("text[data-st]")];
          const labels = text
            .sort((a, b) => Number(a.dataset.st) - Number(b.dataset.st))
            .map((t) => [Number(t.dataset.st), t.textContent!.trim().replace(/\s+/g, " ")]);
          const markers = [...root.querySelectorAll<SVGGElement>("g[data-st]")];
          const ids = [...root.querySelectorAll("[id]")].map((element) => element.id);
          const detached: string[] = [];
          const merged: string[] = [];
          const clipped: string[] = [];
          const ctx = document.createElement("canvas").getContext("2d")!;
          for (const panel of root.querySelectorAll("svg")) {
            const bounds = panel.getBoundingClientRect();
            // A geographic route can include the same short section twice.
            // Different services must never share a single painted path.
            const painted = new Map<string, string>();
            for (const path of panel.querySelectorAll<SVGPathElement>("path[data-route]")) {
              const d = path.getAttribute("d")!;
              const service = path.dataset.route!;
              if (painted.has(d) && painted.get(d) !== service) merged.push(service);
              painted.set(d, service);
            }
            for (const element of panel.querySelectorAll("text,g[data-st]")) {
              const box = element.getBoundingClientRect();
              if (
                box.left < bounds.left ||
                box.top < bounds.top ||
                box.right > bounds.right ||
                box.bottom > bounds.bottom
              )
                clipped.push(element.textContent || element.getAttribute("data-st")!);
            }
            const lines = [...panel.querySelectorAll<SVGPathElement>("path[data-route]")].map((line) => ({
              id: line.dataset.route!,
              ink: new Path2D(line.getAttribute("d")!),
              width: Number(line.getAttribute("stroke-width"))
            }));
            // A circle swept along the center segment of a capsule describes
            // the whole platform. Test against the final curves, after offsetting.
            ctx.lineCap = ctx.lineJoin = "round";
            for (const group of panel.querySelectorAll<SVGGElement>("g[data-st]")) {
              const stop = stations[Number(group.dataset.st)];
              const mark = group.querySelector<SVGGraphicsElement>(":scope > :first-child")!;
              const box = mark.getBBox();
              const matrix = panel.getScreenCTM()!.inverse().multiply(mark.getScreenCTM()!);
              const reaches = lines.some((line) => {
                if (!stop.routes.includes(line.id)) return false;
                ctx.lineWidth = line.width + box.width;
                const half = (box.height - box.width) / 2;
                for (let j = -half; j <= half + 0.001; j += 0.5) {
                  if (ctx.isPointInStroke(line.ink, matrix.e + matrix.c * j, matrix.f + matrix.d * j)) return true;
                }
                return false;
              });
              if (!reaches) detached.push(stop.name);
            }
          }
          const lanes = [...root.querySelector("svg")!.querySelectorAll<SVGPathElement>("path[data-route]")];
          return {
            clipped,
            detached,
            merged,
            labels,
            ids,
            dimensions: [root.width.baseVal.value, root.height.baseVal.value],
            smallest: Math.min(...text.map((t) => Number(t.getAttribute("font-size")))),
            narrowest: Math.min(...lanes.map((line) => Number(line.getAttribute("stroke-width")))),
            services: lanes.map((line) => line.dataset.route).sort(),
            markers: markers.map((g) => Number(g.dataset.st)).sort((a, b) => a - b)
          };
        }, source.stations);
        expect(result.clipped).toEqual([]);
        expect(result.detached).toEqual([]);
        expect(result.merged).toEqual([]);
        expect(new Set(result.ids).size).toBe(result.ids.length);
        expect(result.dimensions).toEqual(projection.posterSize);
        expect(result.smallest).toBeGreaterThanOrEqual(11.4);
        expect(result.narrowest).toBeGreaterThanOrEqual(3);
        expect(result.services).toEqual(edges.flatMap((e) => e.services).sort());
        expect(result.markers).toEqual(source.stations.map((_, i) => i));
        expect(result.labels).toEqual(source.stations.map((s, i) => [i, catalog.labels.labels[s.name] || s.name]));
      }
    );

    test(zone + " " + mode + " names clear markers, text and painted tracks on every sheet", async ({ page }) => {
      const projection = catalog[mode]!;
      await page.setContent(
        `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${inter});font-weight:100 900}body{margin:0}svg{display:block}</style><main></main>`
      );
      await page.evaluate(() => document.fonts.load("570 12px Inter").then(() => true));
      for (const level of projection.levels) {
        const file = zone + "-" + mode + "-" + level;
        const markup = read("dist/zones/" + file + ".svg");
        expect(markup, file).not.toMatch(/<use\b|\bhref=/i);
        expect(markup.match(/<path data-borders=/g), file).toHaveLength(1);
        expect(markup.indexOf("data-borders"), file).toBeLessThan(markup.indexOf("data-route"));
        expect(markup, file).toMatch(/<path data-borders="" d="M[^Z"]+"[^>]+stroke-dasharray=/);
        const audit = await page.evaluate(inspectSheet, markup);
        expect(audit.railCount, file).toBe(audit.targets);
        expect(audit.targetsAligned, file).toBe(true);
        expect(audit.services, file).toEqual(projection.rail.routes.map((route) => route.id).sort());
        // Every PATH target must follow a stroke of its feed color, including
        // on shared track. The two Journal Square variants share one color.
        if (zone === "ny") {
          expect(audit.pathColors, file).toEqual([
            "path-ATW=#FF9900",
            "path-BLU=#4D92FB",
            "path-GRE=#65C100",
            "path-RED=#D93A30",
            "path-YEL=#FF9900"
          ]);
        }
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
}

test("geographic land, water and blur fade out before every sheet edge", async ({ page }) => {
  await page.goto("/map/ny/#view=geographic&s=1&lon=-73.54&lat=40.97");
  const map = page.locator("#map");
  await expect(map.locator('svg[data-sheet^="ny-geographic-"]')).toBeVisible();
  const background = await map.evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(background).toBe("rgb(233, 238, 241)");

  for (const scale of catalog.geographic.levels) {
    const markup = read(`dist/zones/ny-geographic-${scale}.svg`);
    const result = await page.evaluate(
      async ({ markup, background }) => {
        const svg = new DOMParser().parseFromString(markup, "image/svg+xml").querySelector("svg")!;
        // Isolate the geography. Labels can legitimately extend into the margin.
        svg.replaceChildren(svg.querySelector("#coverage")!.closest("g")!);
        const { width, height } = svg.viewBox.baseVal;
        // Use a viewBox twice as wide and tall as the native drawing. Painting
        // the entire view catches both overflows and a seam just inside the edge.
        svg.setAttribute("viewBox", [-width / 2, -height / 2, width * 2, height * 2].join(" "));
        svg.setAttribute("preserveAspectRatio", "none");
        const canvas = document.createElement("canvas");
        canvas.width = 720;
        canvas.height = 600;
        svg.setAttribute("width", String(canvas.width));
        svg.setAttribute("height", String(canvas.height));
        const context = canvas.getContext("2d")!;
        context.fillStyle = background;
        context.fillRect(0, 0, canvas.width, canvas.height);
        const image = new Image();
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML);
        await image.decode();
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        const edgeX = canvas.width / 4;
        const edgeY = canvas.height / 4;
        let leaks = 0,
          land = 0,
          water = 0;
        for (let y = 0; y < canvas.height; y++) {
          for (let x = 0; x < canvas.width; x++) {
            const i = (y * canvas.width + x) * 4;
            if (x <= edgeX || x >= canvas.width - edgeX - 1 || y <= edgeY || y >= canvas.height - edgeY - 1) {
              if (data[i] !== 233 || data[i + 1] !== 238 || data[i + 2] !== 241) leaks++;
            } else if (data[i] === 250) land++;
            else if (data[i] === 190) water++;
          }
        }
        return { leaks, land, water };
      },
      { markup, background }
    );
    expect(result.leaks, "geographic-" + scale).toBe(0);
    expect(result.land).toBeGreaterThan(1000);
    expect(result.water).toBeGreaterThan(1000);
  }
});

test("the same stations lie on Manhattan in both projections", async ({ page }) => {
  const { stations }: Rail = JSON.parse(read("public/zones/ny-rail.json"));
  const coast: ZoneData["coast"] = JSON.parse(read("public/zones/ny-coast.json"));
  const { islands }: Paper = JSON.parse(read("public/zones/ny-paper.json"));
  const diagram = catalog.schematic!.rail.stations;
  const misplaced = await page.evaluate(
    ({ stations, coast, islands, diagram }) => {
      const context = document.createElement("canvas").getContext("2d")!;
      // Locate each island by a known interior station. Array order can change
      // when rebuilding the shoreline or adding a new island to the diagram.
      const penn = stations.findIndex((station) => station.name === "Penn Station");
      const onIsland = (path: Path2D, i: number) => context.isPointInPath(path, ...stations[i].xy, "evenodd");
      const onPaper = (path: Path2D, i: number) => {
        const [x, y] = diagram[i].xy;
        return context.isPointInPath(path, x * 1000, y * 1000);
      };
      const land = coast.map((rings) => new Path2D(rings.map((ring) => "M" + ring.join("L") + "Z").join("")));
      const actual = land.find((path) => onIsland(path, penn))!;
      const drawn = islands.map((path) => new Path2D(path)).find((path) => onPaper(path, penn))!;
      return stations.filter((_, i) => onIsland(actual, i) !== onPaper(drawn, i)).map((s) => s.name);
    },
    { stations, coast, islands, diagram }
  );
  expect(misplaced).toEqual([]);
});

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

test("geographic zoom has room beyond Fit and remembers both frames across rotation", async ({ page }) => {
  // Start with a stale, off-center link well below the zoom floor.
  await page.goto("/map/ny/#view=geographic&s=1&lon=-75&lat=41.9");
  const sheet = page.locator('#map[data-ready] > svg[data-sheet^="ny-geographic-"]');
  const out = page.locator("#out");
  await expect(sheet).toBeVisible();
  await expect(out).toBeDisabled();
  const minimum = await sheet.getAttribute("viewBox");
  await page.reload();
  await expect(out).toBeDisabled();
  await expect(sheet).toHaveAttribute("viewBox", minimum!);
  await page.locator("#fit").click();
  await expect(out).toBeEnabled();
  await expect(sheet).not.toHaveAttribute("viewBox", minimum!);
  await page.mouse.move(1050, 300);
  await page.mouse.wheel(0, 240);
  await page.mouse.wheel(0, 240);
  await expect(out).toBeDisabled();
  await expect(sheet).toHaveAttribute("viewBox", minimum!);

  await page.locator("#layers").click();
  const sizes = [
    [1366, 840],
    [390, 844],
    [844, 390],
    [2040, 1270]
  ];
  const [west, north, east, south] = catalog.geographic.limit;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const map = await page.locator("#map").boundingBox();
    const expected = 0.55 * Math.min((width - 40) / (east - west), (map!.height - 40) / (south - north));
    await expect
      .poll(() => Number(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("s")))
      .toBe(Math.floor(expected));
    await expect(out).toBeDisabled();
  }
  await page.locator("#fit").click();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        sheet.evaluate((svg: SVGSVGElement) => {
          const view = svg.viewBox.baseVal;
          const zone = svg.querySelector<SVGPathElement>("#zoneBoundary")!.getBBox();
          const size = Math.max(zone.width / view.width, zone.height / view.height);
          const inside =
            zone.x >= view.x &&
            zone.y >= view.y &&
            zone.x + zone.width <= view.x + view.width &&
            zone.y + zone.height <= view.y + view.height;
          return (
            inside && size > 0.68 && Math.abs(view.width / view.height - svg.clientWidth / svg.clientHeight) < 0.001
          );
        })
      )
      .toBe(true);
    await expect(out).toBeEnabled();
  }
});

test("a landscape phone can fit either map above the floating switch", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/map/ny/");
  await page.locator("#map[data-ready]").waitFor();
  for (const mode of ["schematic", "geographic"]) {
    await page.locator("#" + mode).click();
    await page.locator("#fit").click();
    const sheet = page.locator(`#map > svg[data-sheet^="ny-${mode}-"]`);
    await expect(page.locator("#out")).toBeEnabled();
    const outline = sheet.locator('[id$="coverage"] rect, [id$="zoneBoundary"]');
    await expect
      .poll(() =>
        outline.evaluate((element: SVGGraphicsElement) => {
          const box = element.getBBox();
          const svg = element.ownerSVGElement!;
          const view = svg.viewBox.baseVal;
          const y = ((box.y + box.height - view.y) * svg.clientHeight) / view.height;
          return svg.getBoundingClientRect().top + y;
        })
      )
      .toBeLessThan((await page.locator("#modes").boundingBox())!.y);
  }
});

test("fit and minimum zoom center the paper with the panel collapsed", async ({ page }) => {
  await page.goto("/map/ny/");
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
