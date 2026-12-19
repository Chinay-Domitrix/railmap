// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { expect, test, type Page } from "./fixtures";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

const camera = (page: Page) => new URLSearchParams(new URL(page.url()).hash.slice(1));
const scale = (page: Page) => Number(camera(page).get("s"));
const diagram = "/map/ny/#view=schematic&lon=0.805&lat=0.551&s=1600";

async function openMap(page: Page, url = diagram) {
  await page.goto(url);
  await expect(page.locator("#map[data-ready] > svg:not([data-pending])")).toBeVisible();
}

/** The marker origin includes the transforms applied while a sheet is moving. */
function grandCentral(page: Page) {
  return page.locator('#map g[data-st="4"]').evaluate((marker: SVGGElement) => {
    const { e: x, f: y } = marker.getScreenCTM()!;
    return { x, y };
  });
}

for (const [mode, url, expected] of [
  ["schematic", diagram, 3200],
  ["geographic", "/map/ny/#view=geographic&lon=-73.977056&lat=40.752998&s=4400", 8800]
] as const) {
  test(mode + " double-tap zooms once over a station and a single tap still selects it", async ({ page }) => {
    await openMap(page, url);
    const { x, y } = await grandCentral(page);
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await expect.poll(() => scale(page)).toBe(expected);
    await expect(page.locator("#detail")).toBeHidden();
    await expect(page.locator("#map > svg:not([data-pending])")).toBeVisible();
    const point = await grandCentral(page);
    expect(Math.hypot(point.x - x, point.y - y)).toBeLessThan(3);
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  });
}

type Contact = [type: "down" | "move" | "up" | "cancel", x: number, y: number, id?: number];

/** Playwright's touchscreen API only taps. Send continuous gestures through
 * the same pointer handlers, stubbing capture only for these synthetic inputs. */
async function contacts(page: Page, ...events: Contact[]) {
  await page.locator("#viewport").evaluate((map: HTMLElement, events) => {
    const capture = map.setPointerCapture;
    map.setPointerCapture = () => {};
    try {
      for (const [type, clientX, clientY, pointerId = 2] of events) {
        map.dispatchEvent(
          new PointerEvent("pointer" + type, { bubbles: true, pointerType: "touch", pointerId, clientX, clientY })
        );
      }
    } finally {
      map.setPointerCapture = capture;
    }
  }, events);
}

test("separate touches and long presses leave the next drag free to pan", async ({ page }) => {
  await openMap(page);
  const initial = camera(page).get("lat");
  await contacts(page, ["down", 110, 300], ["up", 110, 300], ["down", 230, 300], ["move", 230, 400], ["up", 230, 400]);
  await expect.poll(() => camera(page).get("lat")).not.toBe(initial);
  expect(scale(page)).toBe(1600);

  await contacts(page, ["down", 230, 400]);
  await page.waitForTimeout(350);
  await contacts(page, ["up", 230, 400], ["down", 230, 400], ["move", 230, 300], ["up", 230, 300]);
  await expect.poll(() => camera(page).get("lat")).toBe(initial);
  expect(scale(page)).toBe(1600);
});

test("holding the second tap zooms around its origin and reverses at the limit", async ({ page }) => {
  await openMap(page);
  const before = await grandCentral(page);
  await contacts(page, ["down", 143, 321, 1], ["up", 143, 321, 1], ["down", 140, 320], ["move", 156, 460]);
  await expect.poll(() => scale(page)).toBe(3200);
  const after = await grandCentral(page);
  expect(after.x).toBeCloseTo(140 + 2 * (before.x - 140), 0);
  expect(after.y).toBeCloseTo(320 + 2 * (before.y - 320), 0);
  await contacts(page, ["move", 156, 680]);
  await expect(page.locator("#in")).toBeDisabled();
  await expect.poll(() => scale(page)).toBe(3300);
  await contacts(page, ["move", 156, 540], ["up", 156, 540]);
  await expect.poll(() => scale(page)).toBe(1650);
  await expect(page.locator("#viewport")).not.toHaveClass(/dragging/);
  await expect(page.locator("#detail")).toBeHidden();
});

test("a pinch takes over from one-finger zoom and a cancelled contact cannot arm a tap", async ({ page }) => {
  await openMap(page);
  await contacts(page, ["down", 150, 300, 1], ["up", 150, 300, 1], ["down", 150, 300], ["move", 150, 160]);
  await expect.poll(() => scale(page)).toBe(800);
  await contacts(page, ["down", 250, 160, 3], ["move", 350, 160, 3], ["up", 350, 160, 3], ["cancel", 150, 160]);
  await expect.poll(() => scale(page)).toBe(1600);
  const start = camera(page).get("lat");
  await contacts(page, ["down", 150, 160], ["move", 150, 300], ["up", 150, 300]);
  await expect.poll(() => camera(page).get("lat")).not.toBe(start);
  expect(scale(page)).toBe(1600);
});
