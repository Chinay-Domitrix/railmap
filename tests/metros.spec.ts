// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Check the shipped registry and browser paths, including a phone shorter than the region menu. */
import { readFile } from "node:fs/promises";
import { test, expect } from "./fixtures";

test("a short viewport can reach the last metro and carry the local hour between time zones", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 540 });
  await page.goto("/#z=chi&view=geographic&hour=8");
  const sheet = page.locator("#map[data-ready] > svg");
  await expect(sheet).toHaveAttribute("data-sheet", /^chi-geographic-/);
  await page.locator("#zone").click();
  const menu = page.getByRole("menu");
  expect(await menu.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const destination = page.getByRole("menuitem", { name: "San Juan" });
  await destination.scrollIntoViewIfNeeded();
  await expect(destination).toBeInViewport();
  await destination.click();
  await expect(sheet).toHaveAttribute("data-sheet", /^sju-geographic-/);
  await expect(page).toHaveURL(/hour=8/);
  await page.locator("#layers").click();
  await page.locator(".serviceTime").click();
  await expect(page.locator("#hours")).toContainText("San Juan (AST)");
  await page.keyboard.press("Escape");
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const svg = await readFile(await (await waiting).path(), "utf8");
  expect(svg).toContain("Mon · 8 AM–9 AM AST");
});

test("a West Coast service bookmark opens in either projection with the same branch and stops", async ({ page }) => {
  await page.goto("/#z=la&line=arrow-redlands");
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
