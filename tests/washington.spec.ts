// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Exercise the production zone selector, independent of the synthetic coverage fixture. */
import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import type { Rail } from "../src/geo";

const rail: Rail = JSON.parse(readFileSync("public/zones/dc-rail.json", "utf8"));
const calls = (id: string) =>
  rail.routes
    .find((route) => route.id === id)!
    .stopSequences.map((section) => section.map((i) => rail.stations[i].name));

test("Washington station records agree with the local, express and branch patterns", () => {
  const metro = rail.stations.filter((s) => s.routes.some((id) => id.startsWith("metro-")));
  expect(metro).toHaveLength(98);
  for (const route of rail.routes) {
    const stations = rail.stations.flatMap((s, i) => (s.routes.includes(route.id) ? [i] : []));
    expect(new Set(route.stopSequences.flat()), route.id).toEqual(new Set(stations));
  }
  expect(calls("metro-silver").map((stops) => [stops[0], stops.at(-1)])).toEqual([
    ["Ashburn", "Downtown Largo"],
    ["Stadium-Armory", "New Carrollton"]
  ]);
  expect(calls("metro-yellow")[0].at(-1)).toBe("Greenbelt");
  expect(calls("marc-brunswick").map((stops) => stops.at(-1))).toEqual(["Martinsburg", "Frederick"]);
  expect(calls("marc-through")[0]).toEqual([
    "Brunswick",
    "Point of Rocks",
    "Barnesville",
    "Germantown",
    "Metropolitan Grove",
    "Gaithersburg",
    "Rockville",
    "Kensington",
    "Silver Spring",
    "College Park-U of Md",
    "Laurel",
    "Camden Station"
  ]);
  expect(calls("amtrak-40751")).toEqual([
    ["Washington Union Station", "BWI Rail Station", "Baltimore Penn Station"]
  ]);
});

test("switch regions, search by airport code and retain the selection in both DC views", async ({ page }) => {
  await page.goto("/");
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Washington, DC" }).click();
  const map = page.locator("#map > svg");
  await expect(map).toHaveAttribute("data-sheet", /^dc-schematic-/);
  await expect(page).toHaveURL(/z=dc/);
  await expect(page).toHaveTitle("Railmap — Washington, DC");
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("IAD");
  await page.getByRole("option").first().click();
  await expect(page.locator("#detail h2")).toHaveText("Washington Dulles International Airport");
  await page.locator("#detail").getByText("Silver Line", { exact: true }).click();
  await expect(page.locator("#detail ol button")).toHaveText(calls("metro-silver").flat());
  await page.locator("#geographic").click();
  await expect(
    page.locator('svg[data-sheet^="dc-geographic-"] #selection[data-service="metro-silver"]')
  ).toBeVisible();
  await expect(page).toHaveURL(/line=metro-silver/);
  await page.reload();
  await expect(page.locator("#detail h2")).toHaveText("Silver Line");
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "New York Metro" }).click();
  await expect(map).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(page.locator("#geographic")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/view=geographic/);
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.getByRole("button", { name: "Hide Metrorail" })).toHaveCount(0);
});

test("switching regions on mobile keeps the active mode in both directions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#z=ny&view=geographic");
  const map = page.locator("#map[data-ready] > svg");
  await expect(map).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Washington, DC" }).click();
  await expect(map).toHaveAttribute("data-sheet", /^dc-geographic-/);
  await expect(page).toHaveURL(/z=dc&.*view=geographic/);

  await page.locator("#schematic").click();
  await expect(map).toHaveAttribute("data-sheet", /^dc-schematic-/);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "New York Metro" }).click();
  await expect(map).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await expect(page.locator("#schematic")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/z=ny&.*view=schematic/);
});

test("Mobile service bookmarks distinguish the Auto Train terminal from the VRE stop", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#z=dc&line=amtrak-77");
  await expect(page.locator("#detail")).toContainText("Amtrak · 1 station");
  await expect(page.locator("#detail ol button")).toHaveText(["Lorton Auto Train"]);
  await expect(page.locator('#selection[data-service="amtrak-77"] g[data-st]')).toHaveCount(1);
  await expect(page.locator('#selection path[d^="M-7 -7"]')).toHaveCount(1);
});
