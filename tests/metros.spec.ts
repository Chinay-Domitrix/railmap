// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Check the shipped registry and browser paths, including a phone shorter than the region menu. */
import { readFile } from "node:fs/promises";
import { test, expect } from "./fixtures";

test("the zone picker lists the busiest rail networks first and keeps the active zone in place", async ({ page }) => {
  await page.goto("/map/cle/#z=cle");
  await expect(page.locator("#zone")).toContainText("Greater Cleveland");
  await page.locator("#zone").click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Tri-State Area New York",
    "DMV & Baltimore Washington, DC",
    "Greater Boston",
    "Chicagoland",
    "Bay Area San Francisco",
    "Delaware Valley Philadelphia",
    "Gran Santo Domingo",
    "SoCal Los Angeles",
    "Metro Atlanta",
    "South Florida Miami",
    "Área Metro San Juan",
    "Greater Cleveland",
    "Cuba",
    "Oʻahu Honolulu",
    "Reset map and filters",
    "About this map"
  ]);
});

test("a short viewport can reach the last metro and carry the local hour between time zones", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 540 });
  await page.goto("/map/chi/#z=chi&view=geographic&hour=8");
  const sheet = page.locator("#map[data-ready] > svg");
  await expect(sheet).toHaveAttribute("data-sheet", /^chi-geographic-/);
  await page.locator("#zone").click();
  const menu = page.getByRole("menu");
  expect(await menu.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const last = page.getByRole("menuitem", { name: "Oʻahu" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const destination = page.getByRole("menuitem", { name: "Gran Santo Domingo" });
  await destination.scrollIntoViewIfNeeded();
  await expect(destination).toBeInViewport();
  await destination.click();
  await expect(sheet).toHaveAttribute("data-sheet", /^do-geographic-/);
  await expect(page).toHaveURL(/hour=8/);
  await page.locator("#layers").click();
  await page.locator(".serviceTime").click();
  await expect(page.locator("#hours")).toContainText("Gran Santo Domingo (AST)");
  await page.keyboard.press("Escape");
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const svg = await readFile(await (await waiting).path(), "utf8");
  expect(svg).toContain("Mon · 8 AM–9 AM AST");
  expect(svg).toContain("© OpenStreetMap contributors");
});

test("a West Coast service bookmark opens in either projection with the same branch and stops", async ({ page }) => {
  await page.goto("/map/la/#z=la&line=arrow-redlands");
  const selection = (mode: string) =>
    page.locator('#map[data-ready] > svg[data-sheet^="la-' + mode + '-"] #selection[data-service="arrow-redlands"]');
  await expect(selection("schematic")).toBeVisible();
  const stops = page.locator("#detail ol button");
  await expect(stops).toHaveCount(5);
  const names = await stops.allTextContents();
  expect(names).toContain("Redlands - University");
  expect(names).toContain("San Bernardino - Downtown");
  await page.locator("#geographic").click();
  await expect(selection("geographic")).toBeVisible();
  await expect(stops).toHaveText(names);
});

test("Cuba keeps the projection and credit, and clears the previous region's weekly filter", async ({ page }) => {
  await page.goto("/map/do/#z=do&view=geographic&hour=8");
  const sheet = page.locator("#map[data-ready] > svg");
  await expect(sheet).toHaveAttribute("data-sheet", /^do-geographic-/);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Cuba" }).click();
  await expect(sheet).toHaveAttribute("data-sheet", /^cu-geographic-/);
  await expect(page).not.toHaveURL(/hour=/);
  await expect(page.locator(".serviceTime")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "© OpenStreetMap contributors" })).toBeVisible();
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  await page.getByRole("checkbox").click();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const svg = await readFile(await (await waiting).path(), "utf8");
  expect(svg).toContain("© OpenStreetMap contributors");
  expect(svg).not.toContain("8 AM–9 AM AST");
});

test("Fit keeps country and city labels legible on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const zone of ["cu", "do"]) {
    await page.goto(`/map/${zone}/#view=geographic`);
    const sheet = page.locator("#map[data-ready] > svg");
    await expect(sheet).toHaveAttribute("data-sheet", new RegExp("^" + zone + "-geographic-"));
    await page.locator("#fit").click();
    // Wait for the fitted sheet. The landing view centers the region at a closer zoom.
    await expect
      .poll(async () =>
        sheet.locator("text[data-st]").evaluateAll(
          (names) =>
            names.length > 0 &&
            names.every((name) => {
              const box = name.getBoundingClientRect();
              return box.left >= 0 && box.right <= innerWidth && box.height >= 8;
            })
        )
      )
      .toBe(true);
    await expect(page.locator("#out")).toBeEnabled();
    // Changing only a fragment does not request a fresh viewer.
    await page.goto("about:blank");
  }
});
