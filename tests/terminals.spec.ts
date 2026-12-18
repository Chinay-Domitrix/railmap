// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import type { Catalog } from "../src/viewer";

const catalog: Catalog = JSON.parse(readFileSync("dist/zones/ny-index.json", "utf8"));

for (const mode of ["geographic", "schematic"] as const) {
  test(mode + " marks both ends of the 42 St Shuttle at every subway detail level", async ({ page }) => {
    const { rail, levels } = catalog[mode]!;
    const route = rail.routes.find((r) => r.id === "subway-GS")!;
    const [stops] = route.stopSequences;
    expect(stops).toHaveLength(2);
    for (const level of levels.filter((n) => n >= (mode === "schematic" ? 1450 : 2600))) {
      const svg = readFileSync(`dist/zones/ny-${mode}-${level}.svg`, "utf8");
      const covered = await page.evaluate(
        ({ svg, stops, service }) => {
          const drawing = new DOMParser().parseFromString(svg, "image/svg+xml");
          const ends = Array.from(
            drawing.querySelectorAll<SVGPathElement>(`#targets path[data-services~="${service}"]`)
          ).flatMap((path) => [path.getPointAtLength(0), path.getPointAtLength(path.getTotalLength())]);
          // An internal join appears twice, while each true terminus appears once.
          const terminals = ends.filter((p) => !ends.some((q) => p !== q && Math.hypot(p.x - q.x, p.y - q.y) < 0.1));
          return terminals.map((p) =>
            stops.find((id) => {
              const group = drawing.querySelector<SVGGElement>(`g[data-st="${id}"]`);
              if (!group) return false;
              const { e, f } = group.transform.baseVal.getItem(0).matrix;
              const dot = group.querySelector("circle")!;
              return Math.hypot(p.x - e, p.y - f) <= dot.r.baseVal.value;
            })
          );
        },
        { svg, stops, service: route.id }
      );
      expect(covered.sort(), String(level)).toEqual([...stops].sort());
    }
  });
}
