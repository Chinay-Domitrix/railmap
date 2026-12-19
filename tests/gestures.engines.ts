// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { expect, test, type Page } from "@playwright/test";

/** Read a rendered coordinate, including parent transforms and the SVG viewBox. */
function origin(page: Page) {
  return page.locator("#map > svg").evaluate((svg: SVGSVGElement) => svg.getScreenCTM()!.e);
}

/** Playwright supplies a native touchscreen tap but no multi-frame touch drag.
 * Use a dedicated pointer on the viewport for dragging. No synthetic pointer
 * can acquire capture, so restrict the stub to this ID and restore it on exit.
 */
async function touchDrag(page: Page) {
  return page.locator("#viewport").evaluate(async (viewport: HTMLElement) => {
    const capture = viewport.setPointerCapture;
    const pointerId = 77;
    viewport.setPointerCapture = (id) => {
      if (id !== pointerId) capture.call(viewport, id);
    };
    const frame = () => new Promise<number>((resolve) => requestAnimationFrame(() => resolve(performance.now())));
    const intervals: number[] = [];
    let x = 82;
    const fire = (type: string) =>
      viewport.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerType: "touch",
          pointerId,
          isPrimary: true,
          clientX: x,
          clientY: 310,
          button: 0
        })
      );
    try {
      let previous = await frame();
      // Cross the 192px window padding, lift, then return within it before
      // the viewer should start loading the next geographic window.
      for (const delta of [9, -7]) {
        fire("pointerdown");
        for (let step = 0; step < 24; step++) {
          x += delta;
          fire("pointermove");
          const now = await frame();
          intervals.push(Math.round(now - previous));
          previous = now;
        }
        fire("pointerup");
        previous = await frame();
      }
    } finally {
      viewport.setPointerCapture = capture;
    }
    return intervals.sort((a, b) => a - b);
  });
}

async function mouseDrag(page: Page) {
  await page.mouse.move(650, 430);
  await page.mouse.down();
  await page.mouse.move(866, 430, { steps: 24 });
  // A stationary pointer can still be captured. Hold past the idle timer.
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.mouse.down();
  await page.mouse.move(698, 430, { steps: 24 });
  await page.mouse.up();
}

for (const [mode, position] of [
  ["schematic", "s=2700&lon=0.805&lat=0.551"],
  ["geographic", "s=4400&lon=-73.977056&lat=40.752998"]
]) {
  test(mode + " keeps one painted surface across a drag and re-grab", async ({ page, isMobile }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/map/ny/#view=" + mode + "&" + position);
    const scale = new URLSearchParams(position).get("s");
    const sheet = page.locator(`#map[data-ready] > svg[data-sheet="ny-${mode}-${scale}"]:not([data-pending])`);
    await expect(sheet).toBeVisible();
    const first = await sheet.elementHandle();
    const box = await sheet.getAttribute("viewBox");
    const start = await origin(page);
    if (isMobile) {
      const gaps = await touchDrag(page);
      console.log(mode, "touch frame gaps (ms)", { median: gaps[23], p95: gaps[45], max: gaps[47] });
    } else {
      await mouseDrag(page);
    }
    await expect(page.locator("#viewport")).not.toHaveClass(/dragging/);
    await expect.poll(async () => (await origin(page)) - start).toBeCloseTo(48, 1);
    // Wait through the settling period. No native redraw should occur just
    // because the user has lifted their finger or released the mouse.
    await page.waitForTimeout(350);
    expect(await first.evaluate((node) => node === document.querySelector("#map > svg"))).toBe(true);
    expect(await sheet.getAttribute("viewBox")).toBe(box);
    expect((await origin(page)) - start).toBeCloseTo(48, 1);

    if (isMobile) {
      await page.getByRole("button", { name: "Zoom in" }).tap();
    } else {
      await page.mouse.wheel(0, -195);
    }
    await expect(page.locator("#map > svg")).not.toHaveAttribute("viewBox", box!);
    await expect.poll(() => page.locator("#map").evaluate((node) => node.style.transform)).toBe("");
    await expect(page.locator("#loading")).toBeHidden();
    // Both URLs start at Grand Central. A stale transform after zoom can
    // leave the visible station offset from its interactive SVG group.
    const station = page.locator('#map g[data-st="4"]');
    await expect(station).toBeInViewport();
    const center = await station.evaluate((marker: SVGGElement) => {
      const { e: x, f: y } = marker.getScreenCTM()!;
      return { x, y };
    });
    if (isMobile) await page.touchscreen.tap(center.x, center.y);
    else await page.mouse.click(center.x, center.y);
    await expect(page.locator("#detail h2")).toHaveText("Grand Central");
    expect(errors).toEqual([]);
  });
}
