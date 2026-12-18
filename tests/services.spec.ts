// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Regression coverage for the station list and the SVG that appears on selection. */
import { expect, test } from "./fixtures";
import { readFileSync } from "node:fs";
import type { Rail, Zone } from "../src/geo";
import type { Art } from "../src/diagram";
import type { Catalog } from "../src/viewer";
import { terminalIds } from "../src/service";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const rail: Rail = read("public/zones/ny-rail.json");
const crosstown = [
  "Court Sq",
  "21 St",
  "Greenpoint Av",
  "Nassau Av",
  "Metropolitan Av",
  "Broadway",
  "Flushing Av",
  "Myrtle-Willoughby Avs",
  "Bedford-Nostrand Avs",
  "Classon Av",
  "Clinton-Washington Avs",
  "Fulton St",
  "Hoyt-Schermerhorn Sts",
  "Bergen St",
  "Carroll St",
  "Smith-9 Sts",
  "4 Av-9 St",
  "7 Av",
  "15 St-Prospect Park",
  "Fort Hamilton Pkwy",
  "Church Av"
];

function sections(id: string) {
  return rail.routes.find((r) => r.id === id)!.stopSequences.map((seq) => seq.map((i) => rail.stations[i].name));
}

test("ordered sections cover every service, keep branches separate and retain loop returns", () => {
  for (const { id, stopSequences } of rail.routes) {
    const served = rail.stations.flatMap((s, i) => (s.routes.includes(id) ? [i] : []));
    expect(new Set(stopSequences.flat()), id).toEqual(new Set(served));
    expect(
      stopSequences.every((s) => s.length >= 2 && s.every((station, i) => !i || station !== s[i - 1])),
      id
    ).toBe(true);
  }
  expect(sections("subway-G")).toEqual([crosstown]);
  expect(sections("subway-C")[0][0]).toBe("168 St");
  expect(sections("subway-H")).toEqual([
    ["Broad Channel", "Beach 90 St", "Beach 98 St", "Beach 105 St", "Rockaway Park-Beach 116 St"]
  ]);
  expect(sections("subway-A").map((path) => path.at(-1))).toEqual([
    "Far Rockaway-Mott Av",
    "Ozone Park-Lefferts Blvd",
    "Rockaway Park-Beach 116 St"
  ]);
  expect(sections("subway-2")[0].at(-1)).toBe("Flatbush Av-Brooklyn College");
  expect(sections("njt-14")[0].slice(3, 12)).toEqual([
    "Teterboro",
    "Essex Street",
    "Anderson Street",
    "New Bridge Landing",
    "River Edge",
    "Oradell",
    "Emerson",
    "Westwood",
    "Hillsdale"
  ]);
  expect(sections("mnr-2")[0].slice(-7, -3)).toEqual([
    "Patterson",
    "Pawling",
    "Appalachian Trail",
    "Harlem Valley-Wingdale"
  ]);
  expect(sections("jfk-2878")[0]).toEqual([
    "Jamaica",
    "Federal Circle",
    "JFK Terminal 1",
    "JFK Terminal 4",
    "JFK Terminal 5",
    "JFK Terminal 7",
    "JFK Terminal 8",
    "Federal Circle",
    "Jamaica"
  ]);
});

// Independent of the compiled catalog. A stop shared with a commuter
// terminus is a continuation only for the listed intercity services.
const throughServices = {
  ny: {
    Trenton: [36923, 88, 58, 64, 69, 85, 90, 94, 40751, 42947],
    "New Haven": [88, 90, 40751],
    Poughkeepsie: [36921, 68, 81, 95, 36949]
  },
  dc: {
    Perryville: [88, 40751, 90, 36923, 58, 42947, 85, 69],
    Spotsylvania: [88, 42994, 42947, 85, 69, 77],
    Culpeper: [88, 36923, 58],
    Martinsburg: [42994]
  }
};

/** A visible label alone could be detached from the path. Require a marker for the same station ID. */
function labeledStops(zone: string, mode: string, name: string, level: number) {
  const source = readFileSync(`dist/zones/${zone}-${mode}-line-${name}.svg`, "utf8");
  const markup = source.split(`<symbol id="level-${level}">`)[1].split("</symbol>")[0];
  const dots = new Set(Array.from(markup.matchAll(/<g data-st="(\d+)"/g), (m) => Number(m[1])));
  const labels = Array.from(markup.matchAll(/<text [^>]*?data-st="(\d+)"/g), (m) => Number(m[1]));
  return new Set(labels.filter((i) => dots.has(i)));
}

// The registry includes every shipped zone. A new street rail network must
// keep both directional stops legible even on blocks shared by several lines.
const regions: Zone[] = read("public/zones/index.json");
for (const { id: zone } of regions) {
  const catalog: Catalog = read(`dist/zones/${zone}-index.json`);
  for (const mode of ["schematic", "geographic"] as const) {
    if (!catalog[mode]) continue;
    test(`${zone} ${mode} has a marker and name for every call at maximum zoom`, () => {
      const { levels, rail } = catalog[mode]!;
      const timetable = catalog.timetable;
      const missing: string[] = [];
      for (const route of rail.routes) {
        // Where departures have no weekly pattern, check the complete route as displayed at all hours.
        if (!timetable) {
          const shown = labeledStops(zone, mode, route.id, levels.at(-1)!);
          for (const id of route.stopSequences.flat()) {
            if (!shown.has(id)) missing.push(`${route.id} omitted ${id}`);
          }
          continue;
        }
        const calls = timetable.routes[route.id];
        if (!calls) continue;
        // At overview scales adjacent dots may merge. At the final scale a
        // short turn must still contain every call in each hour it represents.
        const drawings = new Map<string, Set<number>>();
        for (let hour = 0; hour < 168; hour++) {
          const variant = route.variants?.find((v) => v.slots.includes(hour));
          const name = variant?.artwork ?? route.id;
          if (!drawings.has(name)) {
            drawings.set(name, labeledStops(zone, mode, name, levels.at(-1)!));
          }
          const shown = drawings.get(name)!;
          for (const [id, profile] of Object.entries(calls)) {
            const day = timetable.profiles[profile][Math.floor(hour / 24)];
            if (day & (1 << (hour % 24)) && !shown.has(Number(id))) missing.push(`${name} at ${hour} omitted ${id}`);
          }
        }
      }
      expect(missing).toEqual([]);
    });
  }
}

for (const zone of ["ny", "dc"] as const) {
  const art: Art = read(`public/zones/${zone}-diagram.json`);
  const rail: Rail = read(`public/zones/${zone}-rail.json`);
  const catalog: Catalog = read(`dist/zones/${zone}-index.json`);
  test(zone + " only trains leaving the region have continuations, once per boundary", () => {
    const expected = Object.entries(throughServices[zone]).flatMap(([name, services]) =>
      services.map((id: number) => `amtrak-${id} ${name}`)
    );
    const actual = rail.routes.flatMap((route) =>
      (route.continuations ?? []).map(({ boundary, stop }) => {
        const calls = route.stopSequences.flat();
        expect(calls, route.id).toContain(stop);
        expect(calls.includes(boundary), route.id).toBe(stop === boundary);
        return `${route.id} ${rail.stations[boundary].name}`;
      })
    );
    expect(actual.sort()).toEqual(expected.sort());
  });

  test(zone + " no service leaves a bare tail beyond its last stop", () => {
    for (const route of rail.routes) {
      for (const mode of ["schematic", "geographic"] as const) {
        const schematic = mode === "schematic";
        const paths = schematic
          ? art.segments.filter((s) => s.routes.includes(route.id)).map((s) => s.path)
          : route.paths;
        const ids = new Set(route.stopSequences.flat());
        const exits = route.continuations ?? [];
        if (schematic) for (const exit of exits) ids.add(exit.boundary);
        const stops = [...ids].map((i) => (schematic ? art.stations[i].xy : rail.stations[i].xy));
        const tolerance = schematic ? 0.05 : 0.000001;
        for (const path of paths) {
          // A closed loop has no loose end. The first vertex on the JFK
          // terminal circuit is a junction on the loop, outside any station.
          if (path[0][0] === path.at(-1)![0] && path[0][1] === path.at(-1)![1]) continue;
          for (const [x, y] of [path[0], path.at(-1)!]) {
            if (stops.some(([u, v]) => Math.hypot(x - u, y - v) < tolerance)) continue;
            if (
              !schematic &&
              exits.some(({ boundary }) => {
                const [u, v] = rail.stations[boundary].xy;
                return Math.hypot(x - u, y - v) < 0.003;
              })
            )
              continue;
            // A through service can consist of several shared track segments.
            const junction = paths.some(
              (other) =>
                other !== path &&
                other.slice(1).some(([u, v], i) => {
                  const [a, b] = other[i];
                  const dx = u - a,
                    dy = v - b;
                  const fraction = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)));
                  return Math.hypot(a + fraction * dx - x, b + fraction * dy - y) < tolerance;
                })
            );
            expect(junction, `${mode} ${route.id} at ${x},${y}`).toBe(true);
          }
        }
      }
    }
  });

  for (const mode of ["schematic", "geographic"] as const) {
    test(`${zone} ${mode} service markers touch their own painted paths and terminal names survive every zoom`, async ({
      page
    }) => {
      const { levels, rail } = catalog[mode]!;
      await page.setContent('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const errors: string[] = [];
      for (const route of rail.routes) {
        const sprite = readFileSync(`dist/zones/${zone}-${mode}-line-${route.id}.svg`, "utf8");
        const ends = [...terminalIds(route.stopSequences)];
        const ids = [...new Set(route.stopSequences.flat())];
        const issues = await page.evaluate(
          ({ levels, ids, ends, sprite, exits }) => {
            const root = document.querySelector("svg")!;
            const doc = new DOMParser().parseFromString(sprite, "image/svg+xml");
            if (doc.querySelector("parsererror")) return ["Invalid SVG sprite"];
            const issues: string[] = [];
            for (const level of levels) {
              const symbol = doc.getElementById("level-" + level);
              if (!symbol) return ["Missing symbol for " + level];
              root.replaceChildren(...symbol.childNodes);
              const track = root.querySelector<SVGPathElement>('path[stroke-width="5"]')!;
              const arrows = root.querySelectorAll<SVGPathElement>('path[d^="M-7 -7"]');
              if (arrows.length !== exits.length) issues.push(`${level} expected ${exits.length} arrows`);
              for (const [i, arrow] of arrows.entries()) {
                const matrix = arrow.transform.baseVal.consolidate()!.matrix;
                const tip = new DOMPoint().matrixTransform(matrix);
                if (!track.isPointInStroke(tip)) issues.push(`${level} detached arrow ${i}`);
                const { boundary, stop } = exits[i];
                const marker = root.querySelector<SVGGElement>(`g[data-st="${stop}"]`)!;
                if (ids.length > 1 && marker.querySelector('circle[r="7"]'))
                  issues.push(`${level} terminal ring at through stop ${stop}`);
                if (boundary !== stop) continue;
                // The tip must sit beyond the marker along the outgoing
                // tangent. Painting a chevron underneath the stop is invisible.
                const origin = new DOMPoint().matrixTransform(marker.transform.baseVal.consolidate()!.matrix);
                const base = origin.matrixTransform(matrix.inverse());
                if (base.x > -14 || Math.abs(base.y) > 0.1) issues.push(`${level} arrow obscured at ${stop}`);
              }
              const markers = [...root.querySelectorAll<SVGGElement>("g[data-st]")];
              const labels = new Set(
                [...root.querySelectorAll<SVGTextElement>("text[data-st]")].map((n) => Number(n.dataset.st))
              );
              for (const id of ends) if (!labels.has(id)) issues.push(`${level} missing terminal ${id}`);
              if (level === levels.at(-1) && labels.size !== ids.length)
                issues.push(`${level} expected ${ids.length} names, found ${labels.size}`);
              if (level === levels.at(-1) && markers.length !== ids.length)
                issues.push(`${level} expected ${ids.length} markers, found ${markers.length}`);
              for (const marker of markers) {
                const id = Number(marker.dataset.st);
                const point = new DOMPoint().matrixTransform(marker.transform.baseVal.consolidate()!.matrix);
                if (!ids.includes(id) || !track.isPointInStroke(point)) issues.push(`${level} detached marker ${id}`);
              }
            }
            return issues;
          },
          { levels, ids, ends, sprite, exits: route.continuations ?? [] }
        );
        errors.push(...issues.map((issue) => route.id + " " + issue));
      }
      expect(errors).toEqual([]);
    });
  }
}

for (const width of [390, 1366]) {
  test(`G is framed from Court Square to Church Avenue at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const mode of ["schematic", "geographic"]) {
      await page.goto("/map/ny/#z=ny&view=" + mode + "&line=subway-G");
      // Hash-only changes do not reload an existing tab.
      if (mode === "geographic") await page.reload();
      const selection = page.locator(`[data-sheet^="ny-${mode}"] #selection[data-service="subway-G"]`);
      await expect(selection).toBeVisible();
      await expect(page.locator("#detail ol button")).toHaveText(crosstown);
      await expect(selection.locator("g[data-st]")).toHaveCount(21);
      await expect(selection.locator("text[data-st]")).toHaveCount(21);
      const ends = await selection.evaluate((group) => {
        const track = group.querySelector<SVGPathElement>('path[stroke-width="5"]')!;
        const panel = document.querySelector("#detail")!.getBoundingClientRect();
        const modes = document.querySelector("#modes")!.getBoundingClientRect();
        return [0, track.getTotalLength()].map((offset) => {
          const point = track.getPointAtLength(offset).matrixTransform(track.getScreenCTM()!);
          const marker = [...group.querySelectorAll<SVGGElement>("g[data-st]")].find((el) => {
            const center = new DOMPoint().matrixTransform(el.getScreenCTM()!);
            return Math.hypot(point.x - center.x, point.y - center.y) < 0.5;
          });
          const label = group.querySelector(`text[data-st="${marker?.dataset.st}"]`);
          if (!label) return "bare end";
          const box = label.getBoundingClientRect();
          if (
            [panel, modes].some(
              (rect) => box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top
            )
          )
            return "obstructed";
          return label.textContent;
        });
      });
      expect(ends.sort()).toEqual(["Church Av", "Court Sq"]);
    }
    await page.getByRole("button", { name: "Bergen St", exact: true }).click();
    await expect(page.locator("#detail h2")).toHaveText("Bergen St");
    await page.locator("#detail .back").click();
    await expect(page.locator("#detail ol button")).toHaveText(crosstown);
  });
}
