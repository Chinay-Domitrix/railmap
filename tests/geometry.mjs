// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Small compiler inputs exercise boundaries that healthy source feeds avoid. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { measureFont } from "../scripts/measure-font";
import { shortTurns } from "../scripts/short-turns";
import { drawCorridors } from "../src/corridors";
import { Cartography } from "../src/map";
import { corridors, geographicCorridors } from "../src/rail-graph";
import { drawService } from "../src/service";
import { Occupied } from "../src/layout-grid";
import { LabelLayout } from "../src/labels";
import { printPosition } from "../src/stations";
import { displayBands, lineDimensions } from "../src/line-style";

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

test("short reverse traces snap between junctions while a distinct bend survives", () => {
  const west = [0, 0];
  const east = [0.002, 0];
  // All three feeds agree on the endpoints. Only the first two agree on
  // the alignment, which is shorter than a normal cross-network match.
  const routes = [
    { id: "a", network: "north", paths: [[west, east]] },
    { id: "b", network: "south", paths: [[east, [0.001, 0.0002], west]] },
    { id: "c", network: "local", paths: [[west, [0.001, 0.0014], east]] }
  ];
  const edges = geographicCorridors({ routes, stations: [] });
  assert.deepEqual(edges.map((edge) => edge.services).sort(), [["a", "b"], ["c"]]);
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
    // The first two x positions round in opposite directions. Taking the
    // difference before rounding would put the second point one unit short.
    coast: [
      [
        [
          [0.00004, 0],
          [0.01006, 0],
          [0, 0.01],
          [0.00004, 0]
        ]
      ]
    ],
    rail: { routes: [], stations: [] },
    routes: new Map(),
    labels: { places: [], water: [], badges: [["absent", "Missing route", 0, 0]] }
  };
  const map = new Cartography(data, assert.fail);
  const svg = map.draw({ center: [0, 0], scale: 1000, width: 200, height: 100 });
  assert.match(svg, /Interior passenger rail map/);
  assert.match(svg, /transform="scale\(\.1\)" d="M1000 500l101 0 -101 100 0 -100Z"/);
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

test("a crowded operator does not change the colors of its neighbors on a geographic sheet", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const data = {
    networks: new Map([
      ["east", { color: "#111" }],
      ["west", { color: "#222" }]
    ]),
    routes: new Map(ids.map((id, i) => [id, { network: i < 4 ? "east" : "west", color: "#" + id.repeat(3) }])),
    trunks: {}
  };
  // At this zoom each operator has space for three stripes. East needs
  // four and falls back to its network color. West can still show both.
  const bands = displayBands(ids, data, 1030, false);
  assert.deepEqual(
    bands.map((band) => band.ids),
    [ids.slice(0, 4), ["e"], ["f"]]
  );
  assert.deepEqual(bands.slice(1), displayBands(["e", "f"], data, 1030, false));
});

test("adding print lanes widens the corridor and preserves the stroke and gap", () => {
  for (const network of ["amtrak", "subway"]) {
    const bar = network === "subway" ? 3 : 3.5;
    for (const count of [2, 3, 4, 8, 16, 32]) {
      const bands = Array.from({ length: count }, () => ({ network }));
      const { pitch, span, bar: width } = lineDimensions(bands, 2600, false, true);
      assert.equal(width, bar);
      assert.equal(pitch - width, 1.25);
      assert.equal(span, count * bar + (count - 1) * 1.25);
    }
  }
});

test("printing fails explicitly if a station cannot sit on its tracks or fit its name", () => {
  const empty = new Occupied();
  assert.throws(() => printPosition([0, 0], 0, [2, 2], empty, [empty], "Island"), /serving tracks for Island/);
  const page = new LabelLayout(40, 40, empty, () => 150);
  const stop = {
    name: "Harborside",
    x: 20,
    y: 20,
    rx: 3,
    ry: 3,
    size: 12,
    major: false,
    preferred: [],
    maxLeader: 0,
    attributes: ""
  };
  assert.throws(() => page.placeAll([stop]), /No room for print labels — Harborside/);
});

test("short turns clip both ends of a straight and retain disconnected calls", () => {
  const stations = [0, 1, 2, 3].map((x) => ({ xy: [x, 0] }));
  const data = { rail: { stations } };
  const route = {
    id: "local",
    paths: [
      [
        [0, 0],
        [3, 0]
      ]
    ],
    stopSequences: [[0, 1, 2, 3]]
  };
  const calendar = { profiles: [[0], [1]], runs: { local: [0, 1, 1, 0] } };
  assert.deepEqual(shortTurns(data, route), []);
  const [short] = shortTurns(data, route, calendar);
  assert.deepEqual(short.route.paths, [
    [
      [1, 0],
      [2, 0]
    ]
  ]);
  assert.deepEqual(short.slots, [0]);
  const disconnected = {
    ...route,
    paths: [
      [
        [0, 0],
        [1, 0]
      ],
      [
        [2, 0],
        [3, 0]
      ]
    ]
  };
  assert.deepEqual(shortTurns(data, disconnected, calendar), []);
});
