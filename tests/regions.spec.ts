// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { readFile } from "node:fs/promises";
import { test, expect } from "./fixtures";

// Only the local coverage build includes the second registry and its empty
// HTML shell. The fixture does not depend on a second real zone shipping.
test.skip(!process.env.RAILMAP_COVERAGE, "Requires the isolated regional build");

test("a geographic-only zone supports mobile export and keeps its mode on exit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/regions\/(?:index\.html|assets\/[\w.-]+)$/, (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ path: ".generated" + path });
  });
  await page.route("**/coast-index.json", async (route) => {
    const catalog = JSON.parse(await readFile("dist/zones/ny-index.json", "utf8"));
    delete catalog.schematic;
    await route.fulfill({ json: catalog });
  });
  await page.route(/\/zones\/coast-geographic-\d+\.svg$/, async (route) => {
    const path = new URL(route.request().url()).pathname.replace("coast-", "ny-");
    const drawing = await readFile("dist" + path, "utf8");
    await route.fulfill({
      body: drawing.replace('data-sheet="ny-', 'data-sheet="coast-'),
      contentType: "image/svg+xml"
    });
  });
  // Hold the next catalog so a second click can cancel the pending switch.
  let release!: () => void;
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/ny-index.json", async (route) => {
    await delay;
    await route.continue();
  });
  const pending = page.waitForRequest("**/ny-index.json");
  await page.goto("/regions/index.html#z=coast&labels=0");
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^coast-geographic-/);
  await expect(page).toHaveURL(/lon=-74\.04500&lat=40\.77000/);
  const hidden = page.locator('#map text[data-net][display="none"]');
  await expect(hidden.first()).toBeAttached();
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe("railmap-coast.svg");
  const svg = await readFile(await download.path(), "utf8");
  expect(svg).toContain("<title>Sample Coast passenger rail</title>");
  expect(svg).not.toContain("Newark AirTrain ©");
  expect(svg).not.toContain('display="none"');
  await expect(hidden.first()).toBeAttached();

  await page.setViewportSize({ width: 1366, height: 840 });
  const choose = async (name: string) => {
    await page.locator("#zone").click();
    await page.getByRole("menuitem", { name }).click();
  };
  await choose("Tri-State Area");
  await pending;
  await choose("Sample Coast");
  const complete = page.waitForEvent("requestfinished", (req) => req.url().endsWith("/ny-index.json"));
  release();
  await complete;
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(page).toHaveTitle("Railmap — Sample Coast");
  await expect(page.locator("#zone")).toContainText("Sample Coast");

  // The picker must now search the selected zone.
  await choose("Tri-State Area");
  await expect(page.locator("#zone")).toContainText("Tri-State Area");
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("Grand Central");
  await expect(page.getByRole("option").first()).toContainText("Grand Central");
  await page.keyboard.press("Escape");
  // A third city should release the earlier pair's unused surface.
  await choose("DMV & Baltimore");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-geographic-/);
  await expect(page.locator('#viewport svg[data-sheet^="coast-"]')).toHaveCount(0);
});
