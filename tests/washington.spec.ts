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

test("prepared mode and zone switches commit in the click and reuse the same surfaces offline", async ({ page }) => {
  await page.goto("/");
  const surfaces = page.locator("#viewport > div > svg");
  await expect(surfaces).toHaveCount(4);
  const requests: string[] = [];
  await page.route("**/zones/*", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  // Observe after the delegated React handler, before timers or another
  // animation frame. A time assertion alone depends on the speed of CI.
  await page.evaluate(() => {
    window.addEventListener("click", (event) => {
      const button = (event.target as Element).closest('#modes button,[role="menuitem"]');
      if (button) document.body.dataset.clicked = document.querySelector<SVGSVGElement>("#map > svg")!.dataset.sheet;
    });
  });
  for (const [action, expected] of [
    ["geographic", "ny-geographic"],
    ["Washington, DC", "dc-geographic"],
    ["schematic", "dc-schematic"],
    ["New York Metro", "ny-schematic"]
  ]) {
    if (action.includes(" ")) {
      await page.locator("#zone").click();
      await page.getByRole("menuitem", { name: action }).click();
    } else await page.locator("#" + action).click();
    await expect(page.locator("body")).toHaveAttribute("data-clicked", new RegExp("^" + expected + "-"));
    await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", new RegExp("^" + expected + "-"));
    await expect(page.locator('#viewport > [aria-hidden="true"]')).toHaveCount(3);
    expect(
      await page.evaluate(() => {
        const ids = [...document.querySelectorAll("#viewport [id]")].map((el) => el.id);
        const refs = document.querySelectorAll("#viewport [mask],#viewport [clip-path],#viewport [filter]");
        return (
          new Set(ids).size === ids.length &&
          [...refs].every((el) => {
            const ref = el.getAttribute("filter") ?? el.getAttribute("clip-path") ?? el.getAttribute("mask")!;
            return el.closest("svg")!.contains(document.getElementById(ref.slice(5, -1)));
          })
        );
      })
    ).toBe(true);
  }
  expect(requests).toEqual([]);
});

test("a failed neighboring catalog is retried on selection", async ({ page }) => {
  await page.route("**/dc-index.json", (route) => route.fulfill({ status: 503 }), { times: 1 });
  const failed = page.waitForResponse(
    (response) => response.url().endsWith("/dc-index.json") && response.status() === 503
  );
  await page.goto("/");
  await failed;
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Washington, DC" }).click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
});

test("a zone change during preparation uses one request and the latest selection", async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  const pattern = "**/zones/dc-schematic-*.svg";
  await page.route(pattern, async (route) => {
    requests++;
    await wait;
    await route.continue();
  });
  const started = page.waitForRequest(pattern);
  await page.goto("/");
  await started;
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Washington, DC" }).click();
  await expect(page.locator("#zone")).toContainText("Washington, DC");
  await page.locator("#geographic").click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-geographic-/);
  release();
  await expect(page.locator('#viewport [aria-hidden] svg[data-sheet^="dc-schematic-"]')).toBeAttached();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-geographic-/);
  await page.locator("#schematic").click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
  expect(requests).toBe(1);
});

test("closing the mobile zone menu does not restyle the atlas", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const artwork = page.locator("#viewport > div > svg");
  await expect(artwork).toHaveCount(4);
  await page.locator("#zone").click();
  const destination = page.getByRole("menuitem", { name: "Washington, DC" });
  await expect(destination).toBeVisible();

  // Counting restyled elements catches a document-wide invalidation even
  // on a fast machine. Elapsed time alone also measures load on CI runners.
  const session = await context.newCDPSession(page);
  const batches: number[] = [];
  session.on("Tracing.dataCollected", ({ value }) => {
    for (const event of value) {
      const args: unknown = event.args;
      if (event.name === "UpdateLayoutTree" && args && typeof args === "object" && "elementCount" in args) {
        batches.push(Number(args.elementCount));
      }
    }
  });
  const finished = new Promise<void>((resolve) => session.once("Tracing.tracingComplete", () => resolve()));
  await session.send("Tracing.start", { categories: "devtools.timeline" });
  await destination.click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
  await expect(destination).toBeHidden();
  await session.send("Tracing.end");
  await finished;
  await session.detach();

  const elements = await artwork.locator("*").count();
  expect(batches.length).toBeGreaterThan(0);
  expect(Math.max(...batches)).toBeLessThan(elements / 2);
});
