// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Each test has an empty browser cache and visits the other city first.
 * Measure from activation, including any outstanding transfers, through
 * the first rendering opportunity with the interactive sheet in front.
 * A preview bitmap or a changed header alone cannot finish the sample. */
import { expect, test } from "@playwright/test";

const budget = 250;
const destinations = [
  { id: "ny", from: "dc", name: "Tri-State Area" },
  { id: "dc", from: "ny", name: "DMV & Baltimore" }
];
const devices = [
  { width: 1366, height: 840 },
  { width: 390, height: 844 }
];

for (const { id, from, name } of destinations) {
  for (const view of ["schematic", "geographic"]) {
    for (const viewport of devices) {
      test(`${name} · ${view} · ${viewport.width}px`, async ({ page }) => {
        const requests: string[] = [];
        page.on("request", (request) => {
          const path = new URL(request.url()).pathname.replace(/^\/atlas\/[a-f0-9]{24}/, "");
          if (path.startsWith("/zones/" + id + "-")) requests.push(path);
        });
        await page.setViewportSize(viewport);
        await page.goto(`/map/${from}/#view=${view}`);
        await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute(
          "data-sheet",
          new RegExp("^" + from + "-" + view)
        );
        await expect(page.locator("#viewport > div > svg")).toHaveCount(2);
        await page.locator("#zone").click();
        const item = page.getByRole("menuitem", { name });
        await item.hover();
        expect(requests).toEqual([]);
        const prefix = id + "-" + view + "-";
        await item.evaluate((button, prefix) => {
          button.addEventListener(
            "click",
            (event) => {
              const start = event.timeStamp;
              const observer = new MutationObserver(() => {
                const sheet = document.querySelector<SVGSVGElement>("#map[data-ready] > svg");
                if (!sheet?.dataset.sheet?.startsWith(prefix)) return;
                observer.disconnect();
                requestAnimationFrame(() => setTimeout(() => performance.measure("cold switch", { start }), 0));
              });
              observer.observe(document.querySelector("#viewport")!, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ["id", "data-ready"]
              });
            },
            { once: true, capture: true }
          );
        }, prefix);
        await item.click();
        await page.waitForFunction(() => performance.getEntriesByName("cold switch").length > 0);
        const { elapsed, catalog, svg } = await page.evaluate((id) => {
          const measure = performance.getEntriesByName("cold switch")[0];
          const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
          // Take the first drawing. The viewer can start preparing the
          // alternate projection immediately after showing this one.
          function responseEnd(extension: string) {
            const request = resources.find(
              (entry) =>
                new URL(entry.name).pathname.replace(/^\/atlas\/[a-f0-9]{24}/, "").startsWith("/zones/" + id + "-") &&
                entry.name.endsWith(extension)
            );
            return Math.round(request!.responseEnd - measure.startTime);
          }
          return { elapsed: measure.duration, catalog: responseEnd(".json"), svg: responseEnd(".svg") };
        }, id);
        await expect(page.locator("#preview img")).toHaveCount(0);
        await expect(page.locator("#searchbox")).toHaveJSProperty("inert", false);
        expect(requests).toContain("/zones/" + id + "-index.json");
        expect(requests.some((path) => path.startsWith("/zones/" + prefix) && path.endsWith(".svg"))).toBe(true);
        console.log(
          `${name} ${view} at ${viewport.width}px took ${elapsed.toFixed(1)} ms (catalog ${catalog} ms, SVG ${svg} ms)`
        );
        expect(elapsed).toBeLessThanOrEqual(budget);
      });
    }
  }
}
