// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "./fixtures";

async function selectHour(page: Page, slot: number) {
  await page.locator(".serviceTime").click();
  await page.locator('select[name="day"]').selectOption(String(Math.floor(slot / 24)));
  await page.locator('select[name="hour"]').selectOption(String(slot % 24));
  await page.getByRole("button", { name: "Show scheduled service" }).click();
  await expect(page).toHaveURL(new RegExp("hour=" + slot + "(?![0-9])"));
}

test("overnight short turns meet their terminal markers in both projections", async ({ page }) => {
  await page.goto("/map/ny/#hour=2&line=subway-M");
  const stops = page.locator("#detail li");
  await expect(stops).toHaveCount(8);
  await expect(stops.first()).toContainText("Myrtle Av");
  await expect(stops.last()).toContainText("Middle Village-Metropolitan Av");
  for (const mode of ["schematic", "geographic"]) {
    await page.locator("#" + mode).click();
    const selection = page.locator(`#map > svg[data-sheet^="ny-${mode}-"] #selection`);
    await expect(selection.locator("g[data-st]")).toHaveCount(8);
    const distances = await selection.evaluate((g) => {
      const path = g.querySelector("path")!;
      const terminals = Array.from(g.querySelectorAll<SVGGElement>('g[data-st]:has(circle[stroke-width="3.2"])'));
      return [0, path.getTotalLength()].map((d) => {
        const p = path.getPointAtLength(d);
        return Math.min(
          ...terminals.map((stop) => {
            const { e, f } = stop.transform.baseVal.getItem(0).matrix;
            return Math.hypot(p.x - e, p.y - f);
          })
        );
      });
    });
    expect(Math.max(...distances)).toBeLessThan(1);
  }
  await selectHour(page, 8);
  await expect(stops).toHaveCount(36);
  await expect(page.locator("#map #selection g[data-st]")).toHaveCount(36);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "DMV & Baltimore" }).click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-geographic-/);
  await expect(page.locator(".serviceTime")).toContainText("Mon · 8 AM");
  await selectHour(page, 146);
  await page.locator('[data-network="vre"]').click();
  await expect(page.locator("#detail")).toContainText("No scheduled stops this hour");
  await page.locator(".serviceTime").click();
  await page.getByRole("button", { name: "Show all hours" }).click();
  await expect(page.locator("#detail")).toContainText("Manassas");
  await expect(page).not.toHaveURL(/hour=/);
});

test("service windows change PATH patterns, search results and current-view exports", async ({ page }) => {
  await page.goto("/map/ny/#hour=2");
  await page.locator('[data-network="path"]').click();
  await expect(page.locator("#detail")).toContainText("2 lines");
  await expect(page.locator("#detail")).toContainText(/via Hoboken/i);
  await selectHour(page, 8);
  await expect(page.locator("#detail")).toContainText("4 lines");
  await expect(page.locator("#detail")).not.toContainText(/via Hoboken/i);
  await page.keyboard.press("Escape");
  await page.locator("#layers").click();
  await expect(page.locator("#layers")).toContainText("Mon · 8 AM");
  await page.locator("#layers").click();
  await page.locator('[data-network="air"]').click();
  await expect(page.locator("#detail")).toContainText("No timetable available");
  await page.keyboard.press("Escape");
  await page.locator("#export").click();
  await page.getByText("Full network", { exact: true }).click();
  await expect(page.locator("#exporter")).toContainText("All hours");
  await page.getByText("Current view", { exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const svg = await readFile(await (await download).path(), "utf8");
  expect(svg).toContain("Mon · 8 AM–9 AM ET");
  await page.keyboard.press("Escape");
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Reset map and filters" }).click();
  await expect(page.locator(".serviceTime")).toContainText("All hours");
});

test("an inactive line closes and leaves search", async ({ page }) => {
  await page.goto("/map/ny/#hour=8&line=subway-W");
  await page.locator("#map[data-ready] #selection").waitFor();
  await selectHour(page, 2);
  await expect(page.locator("#detail")).toHaveCount(0);
  const input = page.getByRole("combobox");
  await input.fill("subway W");
  await expect(page.getByText("No stations or lines found.")).toBeVisible();
});

test("Back uses the current schedule and skips a service once it stops running", async ({ page }) => {
  await page.goto("/map/ny/#hour=8&station=352");
  const card = page.locator("#detail");
  await expect(card.locator("h2")).toHaveText("Trenton");
  await card.getByRole("button", { name: "Northeast Regional" }).click();
  await card.getByRole("button", { name: "Newark Penn", exact: true }).click();
  await selectHour(page, 9);
  await card.locator(".back").click();
  await expect(card.locator("h2")).toHaveText("Northeast Regional");
  await expect(card.locator("ol")).toContainText("Princeton Junction");
  await card.getByRole("button", { name: "Newark Penn", exact: true }).click();
  await selectHour(page, 2);
  await expect(card.locator("h2")).toHaveText("Newark Penn");
  await card.locator(".back").click();
  await expect(card.locator(".back")).toHaveCount(0);
  await expect(card.locator("h2")).toHaveText("Trenton");
  await expect(card).not.toContainText("Northeast Regional");
});

test("a bookmarked station explains missing service", async ({ page }) => {
  await page.goto("/map/dc/#z=dc&hour=146&station=147");
  await expect(page.locator("#detail")).toContainText("No scheduled stops this hour");
});

test("an out-of-range time opens the complete map", async ({ page }) => {
  await page.goto("/map/ny/#hour=168");
  await expect(page.locator(".serviceTime")).toContainText("All hours");
});

test("memory-limited gestures reuse the painted sheet then restore native resolution", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "deviceMemory", { value: 2 }));
  await page.goto("/map/ny/#view=schematic&s=3600&lon=0.805&lat=0.551");
  const map = page.locator("#map[data-ready] > svg");
  // The controls can be ready while the embedded overview is still
  // being replaced. Send the wheel event to the requested Midtown sheet.
  await expect(map).toHaveAttribute("data-sheet", "ny-schematic-4400");
  await expect(map).toBeVisible();
  // Capture inside the first frame. Waiting at the Playwright boundary could
  // let the settle timer run before the assertion on a busy CI host.
  const initial = await map.evaluate(async (svg) => {
    const before = svg.getAttribute("viewBox");
    svg.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 20, clientX: 700, clientY: 400 })
    );
    await new Promise(requestAnimationFrame);
    return { before, after: svg.getAttribute("viewBox"), transform: svg.parentElement!.style.transform };
  });
  expect(initial.transform).toContain("translate3d");
  expect(initial.after).toEqual(initial.before);
  await expect.poll(() => page.locator("#map").evaluate((layer) => layer.style.transform)).toBe("");
  await expect(map).not.toHaveAttribute("viewBox", initial.before!);
  // Promote only the wrapper so a drag never has to promote the SVG.
  await expect(map).toHaveCSS("will-change", "auto");
  await expect(page.locator("#map")).toHaveCSS("will-change", "transform");
  await page.locator("#geographic").click();
  await expect(map).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(page.locator("#viewport > div")).toHaveCount(1);
});

test("overnight connections exclude the closed shuttle", async ({ page }) => {
  await page.goto("/map/ny/#station=4&hour=2");
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  const nearby = page.locator("#detail button").filter({ hasText: "Grand Central-42 St" });
  await expect(nearby).toHaveCount(2);
  await selectHour(page, 8);
  await expect(nearby).toHaveCount(3);
  await page.reload();
  await expect(page.locator(".serviceTime")).toContainText("Mon · 8 AM");
  await expect(nearby).toHaveCount(3);
});

test("a service that crosses an hour boundary shows only the scheduled calls", async ({ page }) => {
  await page.goto("/map/ny/#line=amtrak-85&hour=8");
  await expect(page.locator("#map #selection g[data-st]")).toHaveCount(1);
  await expect(page.locator("#map #selection g[data-st]")).toHaveAttribute("data-st", "352");
  await expect(page.locator("#detail li")).toHaveCount(1);
});

test("a shared stripe with an idle first service opens the operating trains", async ({ page }) => {
  await page.goto("/map/ny/#z=ny&view=schematic&lon=0.68&lat=0.57&s=2700&hour=8");
  // The document includes an interactive-looking preview. Wait for the
  // bookmarked level and pointer handlers before dispatching to a stripe.
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", "ny-schematic-2700");
  await page.mouse.move(700, 400);
  const stripe = page
    .locator('#map #targets [data-route="amtrak-36923"][data-corridor~="njt-2"][data-services~="amtrak-88"]')
    .first();
  await expect(stripe).toBeVisible();
  // Dispatch to the Amtrak stripe even if the hit area of a neighboring
  // stripe covers it. The chooser must inspect the full corridor here.
  await stripe.evaluate((track: SVGPathElement) => {
    const p = track.getPointAtLength(track.getTotalLength() / 2).matrixTransform(track.getScreenCTM()!);
    for (const type of ["pointerdown", "pointerup"])
      track.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: p.x, clientY: p.y }));
  });
  await expect(page.locator("#detail")).toContainText("Northeast Regional");
  await expect(page.locator("#detail")).not.toContainText("Crescent");
  await selectHour(page, 2);
  await expect(page.locator("#detail")).toHaveCount(0);
});

test("resizing while a scheduled line loads reuses its pending artwork", async ({ page }) => {
  let resume: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  let requests = 0;
  await page.route("**/ny-schematic-line-subway-M-run-*.svg", async (route) => {
    requests++;
    await wait;
    await route.continue();
  });
  await page.goto("/map/ny/#hour=2&line=subway-M");
  await expect.poll(() => requests).toBe(1);
  await page.setViewportSize({ width: 1370, height: 845 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  resume!();
  await expect(page.locator("#map #selection")).toBeVisible();
  expect(requests).toBe(1);
});

test("a second platform with no additional services stays out of nearby stops", async ({ page }) => {
  await page.goto("/map/ny/#hour=8&station=395");
  await expect(page.locator("#detail h2")).toHaveText("Washington Street");
  await expect(page.locator("#detail")).toContainText("Newark Light Rail");
  await expect(page.locator("#detail")).not.toContainText("Military Park");
});
