// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { test, expect } from "./fixtures";
import { readFileSync } from "node:fs";
import { corridors, geographicCorridors } from "../src/rail-graph";
import { drawCorridors } from "../src/corridors";
import { orderLines, continuation } from "../src/line-order";
import { project, type Rail, type ZoneData, type Path } from "../src/geo";
import type { Art } from "../src/diagram";

function fixture(paths: Record<string, Path>, samePaint = false): ZoneData {
  const rail: Rail = {
    date: "fixture",
    networks: [{ id: "test", name: "Test", color: "#444" }],
    stations: [],
    routes: Object.entries(paths).map(([id, path], i) => ({
      id,
      name: id,
      network: "test",
      paths: [path],
      stopSequences: [],
      color: samePaint ? "#111" : ["#010101", "#abcdef", "#f00", "#247"][i]
    }))
  };
  return {
    rail,
    schematic: true,
    networks: new Map(rail.networks.map((n) => [n.id, n])),
    routes: new Map(rail.routes.map((r) => [r.id, r]))
  } as ZoneData;
}
function art(data: ZoneData): Art {
  return { stations: {}, segments: data.rail.routes.map((r) => ({ path: r.paths[0], routes: [r.id] })) };
}
test("fork geometry sets the order across bends, partial overlaps and reversed input", () => {
  for (const reverse of [false, true]) {
    const north: Path = [
      [0, 0],
      [40, 0],
      [60, 20],
      [60, 70],
      [90, 100]
    ];
    const south: Path = [
      [30, 100],
      [60, 70],
      [60, 20],
      [40, 0],
      [15, 0]
    ];
    const data = fixture({
      south: reverse ? south.reverse() : south,
      north: reverse ? north.reverse() : north
    });
    const edges = corridors(art(data));
    const joined = orderLines(edges, data, 2700).find((e) => e.bands.length === 2)!;
    expect(joined.path).toHaveLength(4);
    const names = joined.bands.map((b) => b.ids[0]);
    expect(joined.path[0][0] < joined.path.at(-1)![0] ? names : names.reverse()).toEqual(["north", "south"]);
    const { targets } = drawCorridors(edges, data, {
      center: [0, 0],
      scale: 2700,
      width: 500,
      height: 500
    });
    expect(targets.join("")).not.toMatch(/NaN|Infinity/);
  }
});
test("two different services with identical paint do not weld at a touching endpoint", () => {
  const data = fixture(
    {
      west: [
        [0, 0],
        [10, 0]
      ],
      east: [
        [10, 0],
        [30, 0]
      ]
    },
    true
  );
  const [a, b] = orderLines(corridors(art(data)), data, 4400);
  expect(a.ends[1].others).toContain(b.ends[0]);
  expect(continuation(a.ends[1], a.bands[0])).toBeUndefined();
});
test("geographic matching follows reverse survey traces but rejects crossings and adjacent lines", () => {
  const data = fixture({
    main: [
      [0, 0],
      [0.03, 0]
    ],
    returning: [
      [0.024, 0.00022],
      [0.012, 0.00015],
      [0.006, 0.00018]
    ],
    crossing: [
      [0.016, -0.025],
      [0.016, 0.025]
    ],
    separate: [
      [0.005, 0.003],
      [0.025, 0.003]
    ]
  });
  const edges = geographicCorridors(data.rail);
  const shared = edges.filter((e) => e.services.length > 1);
  expect(shared).toHaveLength(1);
  expect(shared[0].services).toEqual(["main", "returning"]);
  const [a, b] = [shared[0].path[0], shared[0].path.at(-1)!];
  expect(Math.abs(a[0] - b[0])).toBeCloseTo(0.018, 3);
  expect(new Set(edges.flatMap((e) => e.services)).size).toBe(4);
});
test("only services stopping at a hub are snapped to the platform", () => {
  const { rail } = fixture({
    west: [
      [-0.02, 0],
      [-0.0003, 0]
    ],
    north: [
      [0, -0.02],
      [0, -0.0004]
    ],
    through: [
      [-0.01, 0.0015],
      [0.01, 0.0015]
    ]
  });
  rail.stations.push({ name: "Hub", xy: [0, 0], routes: ["west", "north"] });
  const edges = geographicCorridors(rail);
  const linked = edges.filter((e) => e.path.some(([x, y]) => x === 0 && y === 0));
  expect(linked.flatMap((e) => e.services).sort()).toEqual(["north", "west"]);
});
test("Newark approaches join in blocks before Secaucus and stay separate from the lower level", () => {
  const diagram: Art = JSON.parse(readFileSync("public/zones/ny-diagram.json", "utf8"));
  const {
    schematic: { rail }
  } = JSON.parse(readFileSync("dist/zones/ny-index.json", "utf8")) as { schematic: { rail: Rail } };
  const data = {
    rail,
    schematic: true,
    networks: new Map(rail.networks.map((n) => [n.id, n])),
    routes: new Map(rail.routes.map((r) => [r.id, r]))
  } as ZoneData;
  const edges = corridors(diagram);
  const penn = rail.stations.find((station) => station.name === "Penn Station")!.xy[0];
  for (const level of [555, 1030, 1650, 2700, 4400]) {
    const runs = orderLines(edges, data, level);
    const hudson = runs.find((e) => e.path[0][0] === 0.61 && e.path.at(-1)![0] === penn)!;
    const west = runs.find((e) => e.path[0][0] === 0.54 && e.path.at(-1)![0] === 0.61)!;
    const order = (e: typeof hudson) => e.bands.map((b) => (b.network === "amtrak" ? "amtrak" : b.ids[0]));
    expect(order(west)).toEqual(order(hudson));
    expect(order(hudson).slice(0, 3)).toEqual(["njt-2", "njt-7", "njt-8"]);
    expect(order(hudson).slice(3).sort()).toEqual(["amtrak", "njt-10", "njt-11", "njt-16"]);
    const lower = runs.find((e) => e.path[0][0] === 0.61 && e.path.at(-1)![0] === 0.64)!;
    expect(lower.services.sort()).toEqual(["njt-14", "njt-5", "njt-6", "njt-9"]);
    expect(
      runs.filter((e) => e.path.some(([x, y]) => x === 0.64 && y === 0.637)).flatMap((e) => e.services)
    ).not.toContain("njt-16");
    expect(new Set(runs.flatMap((r) => r.bands.flatMap((b) => b.ids))).size).toBe(rail.routes.length);
  }
});

function projectedNewYork() {
  const rail: Rail = JSON.parse(readFileSync("public/zones/ny-rail.json", "utf8"));
  for (const station of rail.stations) station.xy = project(station.xy);
  for (const route of rail.routes) route.paths = route.paths.map((path) => path.map(project));
  return rail;
}

test("Queens shares one LIRR alignment through Hunterspoint and one fork toward Woodside", () => {
  const rail = projectedNewYork();
  const edges = geographicCorridors(rail).filter((edge) => edge.services.some((id) => id.startsWith("lirr-")));
  const pennApproach = edges.find(
    ({ path, services }) =>
      services.includes("amtrak-40751") &&
      Math.min(...path.map(([x]) => x)) < -73.949 &&
      Math.max(...path.map(([x]) => x)) > -73.944
  )!;
  const branches = pennApproach.services.filter((id) => id.startsWith("lirr-"));
  expect(branches).toHaveLength(11);
  // Two offset survey junctions used to leave three extra sides of a
  // triangle here. Exactly two LIRR runs should meet where Amtrak diverges.
  const [x, y] = project([-73.91001, 40.75159]);
  const fork = edges.filter(({ path }) => [path[0], path.at(-1)!].some(([u, v]) => Math.hypot(x - u, y - v) < 0.002));
  expect(fork).toHaveLength(2);
  for (const edge of fork) expect(edge.services.filter((id) => id.startsWith("lirr-"))).toEqual(branches);
});

test("overview stripes meet at a local junction even when its marker is omitted", () => {
  const data = fixture({
    blue: [
      [0, 0],
      [100, 0],
      [100, 100]
    ],
    green: [
      [0, 0],
      [100, 0],
      [200, 0]
    ],
    gold: [
      [0, 0],
      [100, 0],
      [100, -100]
    ]
  });
  data.rail.stations.push({ name: "Junction", xy: [0.1, 0], routes: ["blue", "green", "gold"] });
  const edges = corridors(art(data));
  for (const scale of [245, 390]) {
    const { targets } = drawCorridors(edges, data, { center: [0.1, 0], scale, width: 200, height: 200 });
    const bundle = targets.filter((target) => target.includes("data-corridor"));
    expect(bundle).toHaveLength(3);
    for (const target of bundle) expect(target).toContain("100,100");
  }
});

test("Hoboken has one joint approach for PATH and commuter rail, including the turnback", () => {
  const rail = projectedNewYork();
  const { xy, routes } = rail.stations.find((s) => s.name === "Hoboken")!;
  const approaches = geographicCorridors(rail).filter(
    ({ path, services }) =>
      services.some((id) => id.startsWith("path-")) && path.some(([x, y]) => Math.hypot(x - xy[0], y - xy[1]) < 1e-8)
  );
  expect(approaches).toHaveLength(1);
  expect(approaches[0].services.sort()).toEqual(routes.filter((id) => id !== "njt-4").sort());
});

test("the PATH platform on a shared regional corridor remains visible", () => {
  const { geographic } = JSON.parse(readFileSync("dist/zones/ny-index.json", "utf8")) as {
    geographic: { rail: Rail };
  };
  const harrison = geographic.rail.stations.findIndex((s) => s.name === "Harrison" && s.routes.includes("path-RED"));
  const svg = readFileSync("dist/zones/ny-geographic-11800.svg", "utf8");
  expect(svg).toContain(`data-st="${harrison}" data-net="path"`);
});

// The tightest fork lies west of Secaucus, where PATH leaves the shared
// alignment just before the Hoboken branch. Sample the short run in between.
const approaches = [-74.14, -74.1216, -74.09, -74.063] as const;
for (const [mode, scale, sections] of [
  ["schematic", 2700, [0.58, 0.645]],
  ["geographic", 4400, approaches],
  ["geographic", 7200, approaches],
  ["geographic", 11800, approaches]
] as const) {
  test(`${mode} SVG at ${scale} keeps all seven stripes in order through the Secaucus approaches`, async ({ page }) => {
    const { center, extent } = JSON.parse(readFileSync("dist/zones/ny-index.json", "utf8"))[mode];
    await page.setContent(readFileSync(`dist/zones/ny-${mode}-${scale}.svg`, "utf8"));
    const ids = ["njt-2", "njt-7", "njt-8", "njt-10", "njt-11", "njt-16", "amtrak-40751"];
    const cuts = sections.map((lon) => (lon - center[0]) * scale + Math.ceil(extent[0] * scale) / 2);
    // Measure the visible strokes, including the curve through the geographic
    // junction. Checking the service catalog alone misses overpainted routes.
    const samples = await page.evaluate(
      ({ ids, cuts }) => {
        const targets = document.getElementById("targets")!;
        const painted = new Map(
          [
            ...targets.previousElementSibling!.querySelectorAll<SVGPathElement>('path[stroke]:not([stroke="white"])')
          ].map((p) => [p.getAttribute("d"), p])
        );
        return cuts.map((x) =>
          ids
            .map((id) => {
              const target = [
                ...targets.querySelectorAll<SVGPathElement>(`[data-corridor~="amtrak-40751"][data-services~="${id}"]`)
              ].find((p) => {
                const box = p.getBBox();
                return x > box.x && x < box.x + box.width;
              })!;
              const path = painted.get(target.getAttribute("d"))!;
              let lo = 0,
                hi = path.getTotalLength();
              const east = path.getPointAtLength(0).x < x;
              for (let i = 0; i < 24; i++) {
                const mid = (lo + hi) / 2;
                if (path.getPointAtLength(mid).x < x === east) lo = mid;
                else hi = mid;
              }
              return { id, y: path.getPointAtLength(lo).y, width: +path.getAttribute("stroke-width")! };
            })
            .sort((a, b) => a.y - b.y)
        );
      },
      { ids, cuts }
    );
    for (const lanes of samples) {
      expect(lanes.map((s) => s.id)).toEqual(samples[0].map((s) => s.id));
      for (const [i, next] of lanes.slice(1).entries()) {
        const gap = next.y - lanes[i].y;
        expect(gap).toBeGreaterThan((next.width + lanes[i].width) / 2);
        expect(gap).toBeLessThan(5);
      }
    }
  });
}

test("the overview keeps the Newark Penn approach on one side of Amtrak", async ({ page }) => {
  const { center, extent } = JSON.parse(readFileSync("dist/zones/ny-index.json", "utf8")).schematic;
  for (const scale of [245, 390]) {
    await page.setContent(readFileSync(`dist/zones/ny-schematic-${scale}.svg`, "utf8"));
    const x = (0.505 - center[0]) * scale + Math.ceil(extent[0] * scale) / 2;
    const approach = page.locator('#targets [data-corridor~="amtrak-40751"][data-corridor~="njt-16"]');
    const lanes = await approach.evaluateAll((paths: SVGPathElement[], x) => {
      return paths
        .filter((p) => {
          const box = p.getBBox();
          return x > box.x && x < box.x + box.width;
        })
        .map((path) => path.dataset.services);
    }, x);
    expect(lanes).toHaveLength(2);
    expect(lanes).toContain("njt-10 njt-11 njt-16");
  }
});

test("the Newark branches merge smoothly into their matching colors west of Secaucus", async ({ page }) => {
  for (const scale of [1030, 700, 555]) {
    await page.setContent(readFileSync(`dist/zones/ny-schematic-${scale}.svg`, "utf8"));
    const merges = await page.evaluate(() => {
      const ink = document.getElementById("targets")!.previousElementSibling!;
      const paths = [...ink.querySelectorAll<SVGPathElement>('path[data-net="njt"]:not([stroke="white"])')];
      return ["njt-10 njt-11", "njt-2 njt-7 njt-8"].map((group) => {
        const trunk = paths.find((p) => p.dataset.services === group && p.getAttribute("d")!.includes("C"))!;
        const joint = trunk.getPointAtLength(0);
        const incoming = paths.filter((p) => {
          const end = p.getPointAtLength(p.getTotalLength());
          return Math.hypot(end.x - joint.x, end.y - joint.y) < 0.03;
        });
        // Walking the actual SVG catches a hook even when all endpoints
        // and service IDs agree. Both approaches travel east, one from
        // below the trunk and the other from above it.
        const forward = incoming.every((path) => {
          const length = path.getTotalLength();
          const directionY = Math.sign(joint.y - path.getPointAtLength(0).y);
          for (let step = 0.25; step <= 6; step += 0.25) {
            const a = path.getPointAtLength(length - step);
            const b = path.getPointAtLength(length - step + 0.25);
            if (b.x <= a.x || (b.y - a.y) * directionY < 0) return false;
          }
          return true;
        });
        return {
          group,
          incoming: incoming
            .map((p) => p.dataset.services)
            .sort()
            .join(" "),
          through: incoming.at(-1)!.getAttribute("stroke") === trunk.getAttribute("stroke"),
          forward
        };
      });
    });
    for (const merge of merges) {
      expect(merge.incoming).toBe(merge.group);
      expect(merge.forward).toBe(true);
      expect(merge.through).toBe(true);
    }
  }
});

test("a service taking both arms of a Y shares one join between its neighbours", () => {
  const data = fixture({
    north: [
      [0, 0],
      [50, 0],
      [100, -50]
    ],
    both: [
      [0, 0],
      [100, 0]
    ],
    south: [
      [0, 0],
      [100, 0]
    ]
  });
  const diagram = art(data);
  diagram.segments.push({
    routes: ["both"],
    path: [
      [50, 0],
      [100, -50]
    ]
  });
  const edges = corridors(diagram);
  const stem = orderLines(edges, data, 2700).find((e) => e.bands.length === 3)!;
  expect(stem.bands.map((b) => b.ids[0])).toEqual(["north", "both", "south"]);
  const { targets } = drawCorridors(edges, data, { center: [0, 0], scale: 2700, width: 500, height: 500 });
  const endpoints = targets
    .filter((t) => t.includes('data-route="both"'))
    .map((t) => {
      const points = t.match(/ d="([^"]+)"/)![1].match(/[\d.]+,[\d.]+/g)!;
      return [points[0], points.at(-1)];
    });
  expect(endpoints).toHaveLength(3);
  expect(endpoints[0].some((p) => endpoints.every((pair) => pair.includes(p)))).toBe(true);
});
