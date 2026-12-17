// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Small compiler inputs exercise boundaries that healthy source feeds avoid. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { measureFont } from "../scripts/measure-font";
import { drawCorridors } from "../src/corridors";
import { Cartography } from "../src/map";
import { corridors } from "../src/rail-graph";
import { drawService } from "../src/service";

test("repeated vertices do not add tracks and an off-axis section fails compilation", () => {
  const trace = (path) => corridors({ segments: [{ routes: ["coast"], path }] });
  const horizontal = [
    [0, 0],
    [20, 0]
  ];
  assert.deepEqual(trace([[0, 0], ...horizontal]), trace(horizontal));
  assert.throws(
    () =>
      trace([
        [0, 0],
        [20, 10]
      ]),
    /Invalid schematic angle/
  );
});

test("a subpixel approach keeps its corner and the exact terminal position", () => {
  const route = { id: "local", network: "light" };
  const data = {
    schematic: true,
    rail: { stations: [] },
    routes: new Map([[route.id, route]]),
    networks: new Map([["light", { color: "#123456" }]])
  };
  const edge = {
    services: [route.id],
    path: [
      [0, 0],
      [0.01, 0],
      [0.01, 0.00025]
    ]
  };
  const camera = { center: [0, 0], scale: 1000, width: 100, height: 100 };
  const drawing = drawCorridors([edge], data, camera);
  assert.match(drawing.targets[0], /d="M50,50L60,50L60,50\.25"/);
});

test("font measurement rejects missing strings as well as unmeasured weights", async () => {
  const bytes = await readFile("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
  const width = await measureFont(bytes.toString("base64"), ["East Point"]);
  assert.ok(width("East", 570, 10) > 0);
  assert.throws(() => width("West", 570, 10), /Missing font measurement for 570 West/);
  assert.throws(() => width("Point", 900, 10), /Missing font measurement for 900 Point/);
});

test("a sheet entirely inside its zone needs no blur and ignores badges for missing routes", () => {
  const data = {
    zone: {
      name: "Interior",
      boundary: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1]
      ]
    },
    coast: [],
    rail: { routes: [], stations: [] },
    routes: new Map(),
    labels: { places: [], water: [], badges: [["absent", "Missing route", 0, 0]] }
  };
  const map = new Cartography(data, assert.fail);
  const svg = map.draw({ center: [0, 0], scale: 1000, width: 200, height: 100 });
  assert.match(svg, /Interior passenger rail map/);
  assert.doesNotMatch(svg, /unmapped|Missing route/);
});

test("terminals keep both rings when their labels need the compact layout", () => {
  const path = [
    [-0.01, 0],
    [0.01, 0]
  ];
  const data = { rail: { stations: path.map((xy, i) => ({ xy, name: i ? "Harborside" : "Riverside" })) } };
  const route = { network: "coast", color: "#123456", paths: [path], stopSequences: [[0, 1]] };
  const sizes = new Set();
  const { markup } = drawService(
    data,
    route,
    { center: [0, 0], scale: 1000, width: 100, height: 64 },
    (name, weight, size) => {
      sizes.add(size);
      return name.length * size;
    }
  );
  assert.ok(sizes.has(14) && sizes.has(11));
  for (const id of [0, 1]) {
    assert.match(markup, new RegExp('data-st="' + id + '"[^>]+><circle r="7"'));
  }
});
