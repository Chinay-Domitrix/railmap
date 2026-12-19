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

/** Advance the application one frame at a time, independently of CI load. */
async function pauseAfterLoad(page: Page) {
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
}

/** Measure the animation on the painted surface. URL updates are debounced. */
function magnification(page: Page) {
  return page.locator("#map").evaluate((layer) => new DOMMatrix(getComputedStyle(layer).transform).a);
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
    await pauseAfterLoad(page);
    const initial = scale(page);
    const { x, y } = await grandCentral(page);
    await page.touchscreen.tap(x, y);
    await page.clock.runFor(16);
    await expect(page.locator("#detail h2")).toHaveText("Grand Central");
    expect(scale(page)).toBe(initial);
    await page.touchscreen.tap(x, y);
    await page.clock.runFor(64);
    const midway = await magnification(page);
    expect(midway).toBeGreaterThan(1);
    expect(midway).toBeLessThan(2);
    await page.clock.runFor(64);
    expect(await magnification(page)).toBeGreaterThan(midway);
    await page.clock.runFor(120);
    // Let the replacement artwork load on the browser's own frame clock.
    await page.clock.resume();
    await expect.poll(() => scale(page)).toBe(expected);
    await expect(page.locator("#detail")).toBeHidden();
    await expect(page.locator("#map > svg:not([data-pending])")).toBeVisible();
    const point = await grandCentral(page);
    expect(Math.hypot(point.x - x, point.y - y)).toBeLessThan(3);
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.locator("#detail h2")).toHaveText("Grand Central");
    await expect.poll(() => camera(page).get("station")).toBe("4");
  });
}

test("a card covering the tap still allows a reduced-motion double-tap and respects maximum zoom", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMap(page, diagram.replace("0.551", "0.40"));
  await pauseAfterLoad(page);
  const { x, y } = await grandCentral(page);
  await page.touchscreen.tap(x, y);
  await page.clock.runFor(16);
  const card = await page.locator("#detail").boundingBox();
  expect(y).toBeGreaterThan(card!.y);
  expect(y).toBeLessThan(card!.y + card!.height);
  await page.touchscreen.tap(x, y);
  await page.clock.runFor(16);
  expect(await magnification(page)).toBeCloseTo(2);
  await expect(page.locator("#detail")).toBeHidden();
  await page.clock.runFor(350);
  for (let n = 0; n < 2; n++) {
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await page.clock.runFor(350);
    expect(scale(page)).toBe(3300);
  }
});

/** Choose a real touch target, excluding marker hit areas and overlaid controls. */
function trackPoint(page: Page, selector: string) {
  return page.locator("#map #targets " + selector).evaluateAll((tracks) => {
    for (const track of tracks as SVGPathElement[]) {
      for (let d = 0; d < track.getTotalLength(); d += 2) {
        const p = track.getPointAtLength(d).matrixTransform(track.getScreenCTM()!);
        const x = Math.round(p.x),
          y = Math.round(p.y);
        // Native touch events round coordinates differently across engines.
        // Stay clear of station hit areas on both sides of the sampled pixel.
        const onTrack = (dx: number, dy: number) =>
          document.elementFromPoint(x + dx, y + dy)?.closest("[data-route]") === track;
        if (onTrack(0, 0) && onTrack(-2, 0) && onTrack(2, 0) && onTrack(0, -2) && onTrack(0, 2)) return { x, y };
      }
    }
    throw new Error("No exposed track in the viewport");
  });
}

test("a line opens on the first frame and fits only after the double-tap window", async ({ page }) => {
  await openMap(page, "/map/ny/#networks=sir");
  await pauseAfterLoad(page);
  const initial = scale(page);
  const { x, y } = await trackPoint(page, '[data-route="subway-SI"]');
  await page.touchscreen.tap(x, y);
  await page.clock.runFor(16);
  await expect(page.locator("#detail")).toContainText("Tottenville");
  expect(scale(page)).toBe(initial);
  await page.clock.runFor(400);
  expect(scale(page)).toBeGreaterThan(initial);
});

test("a double-tap on shared track preserves the station card and its Back history", async ({ page }) => {
  await openMap(page, diagram + "&station=611");
  await pauseAfterLoad(page);
  const title = page.locator("#detail h2");
  await expect(title).toHaveText("Grand Central-42 St");
  const station = await grandCentral(page);
  await page.touchscreen.tap(station.x, station.y);
  await page.clock.runFor(16);
  await expect(title).toHaveText("Grand Central");
  const { x, y } = await trackPoint(page, "[data-corridor]");
  await page.touchscreen.tap(x, y);
  await page.clock.runFor(16);
  await expect(title).toHaveText("Lines here");
  await page.touchscreen.tap(x, y);
  await page.clock.runFor(64);
  await expect(title).toHaveText("Grand Central");
  expect(camera(page).get("station")).toBe("4");
  await page.clock.runFor(350);
  expect(scale(page)).toBe(3200);
  const back = await page.getByRole("button", { name: "Back", exact: true }).boundingBox();
  await page.touchscreen.tap(back!.x + back!.width / 2, back!.y + back!.height / 2);
  await page.clock.runFor(16);
  await expect(title).toHaveText("Grand Central-42 St");
  expect(scale(page)).toBe(1600);
  // A single tap on a corridor leaves the current camera in place.
  const track = await trackPoint(page, "[data-corridor]");
  await page.touchscreen.tap(track.x, track.y);
  await page.clock.runFor(400);
  await expect(title).toHaveText("Lines here");
  expect(scale(page)).toBe(1600);
});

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

test("a late first frame still zooms gradually and a pan takes over at the painted scale", async ({ page }) => {
  await openMap(page);
  await pauseAfterLoad(page);
  await contacts(page, ["down", 150, 300], ["up", 150, 300], ["down", 150, 300], ["up", 150, 300]);
  // Deliver just one frame after a long stall, as when painting a large SVG.
  await page.clock.fastForward(180);
  const ratio = await magnification(page);
  expect(ratio).toBeGreaterThan(1);
  expect(ratio).toBeLessThan(1.1);
  await contacts(page, ["down", 180, 300], ["move", 180, 340], ["up", 180, 340]);
  await page.clock.runFor(400);
  expect(scale(page)).toBeCloseTo(1600 * ratio, 0);
  expect(scale(page)).toBeLessThan(3200);
});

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

test("a blank tap dismisses the open card only after the second-tap window", async ({ page }) => {
  await openMap(page, diagram + "&station=4");
  await pauseAfterLoad(page);
  await contacts(page, ["down", 130, 280], ["up", 130, 280]);
  await page.clock.runFor(160);
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  await page.clock.runFor(160);
  await expect(page.locator("#detail")).toBeHidden();
  expect(scale(page)).toBe(1600);
});
