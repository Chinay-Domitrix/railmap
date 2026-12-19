// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Exercise the production zone selector, independent of the synthetic coverage fixture. */
import { readFileSync } from "node:fs";
import { test, expect, mapURL, type Page } from "./fixtures";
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
  expect(calls("amtrak-40751")).toEqual([["Washington Union Station", "BWI Rail Station", "Baltimore Penn Station"]]);
});

test("switch regions, search by airport code and retain the selection in both DC views", async ({ page }) => {
  await page.goto("/map/ny/");
  const map = page.locator("#map[data-ready] > svg");
  await expect(map).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "DMV & Baltimore" }).click();
  await expect(map).toHaveAttribute("data-sheet", /^dc-schematic-/);
  await expect(page).toHaveURL(mapURL("dc", "schematic"));
  await expect(page).toHaveTitle("Railmap — DMV & Baltimore");
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("IAD");
  await page.getByRole("option").first().click();
  await expect(page.locator("#detail h2")).toHaveText("Washington Dulles International Airport");
  await page.locator("#detail").getByText("Silver Line", { exact: true }).click();
  await expect(page.locator("#detail ol button")).toHaveText(calls("metro-silver").flat());
  await page.locator("#geographic").click();
  await expect(page.locator('svg[data-sheet^="dc-geographic-"] #selection[data-service="metro-silver"]')).toBeVisible();
  await expect(page).toHaveURL(/line=metro-silver/);
  await page.reload();
  await expect(page.locator("#detail h2")).toHaveText("Silver Line");
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Tri-State Area" }).click();
  await expect(map).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(page.locator("#geographic")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/view=geographic/);
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.getByRole("button", { name: "Hide Metrorail" })).toHaveCount(0);
});

test("switching regions on mobile keeps the active mode in both directions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/map/ny/#view=geographic");
  const map = page.locator("#map[data-ready] > svg");
  await expect(map).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "DMV & Baltimore" }).click();
  await expect(map).toHaveAttribute("data-sheet", /^dc-geographic-/);
  await expect(page).toHaveURL(mapURL("dc", "geographic"));

  await page.locator("#schematic").click();
  await expect(map).toHaveAttribute("data-sheet", /^dc-schematic-/);
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Tri-State Area" }).click();
  await expect(map).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await expect(page.locator("#schematic")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(mapURL("ny", "schematic"));
});

test("Mobile service bookmarks distinguish the Auto Train terminal from the VRE stop", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/map/dc/#line=amtrak-77");
  await expect(page.locator("#detail")).toContainText("Amtrak · 1 station");
  await expect(page.locator("#detail ol button")).toHaveText(["Lorton Auto Train"]);
  await expect(page.locator('#selection[data-service="amtrak-77"] g[data-st]')).toHaveCount(1);
  await expect(page.locator('#selection path[d^="M-7 -7"]')).toHaveCount(1);
});

/** Hold a response until assertions have observed the intermediate frame. */
function holdRequest() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

async function choose(page: Page, name: string) {
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name }).click();
}

/** Populate the two-city working set through real visits. */
async function visitBoth(page: Page) {
  await page.goto("/map/ny/");
  const surfaces = page.locator("#viewport > div > svg");
  await expect(surfaces).toHaveCount(2);
  await choose(page, "DMV & Baltimore");
  await expect(surfaces).toHaveCount(4);
  await choose(page, "Tri-State Area");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
}

test("prepared mode and zone switches commit in the click and reuse the same surfaces offline", async ({ page }) => {
  await visitBoth(page);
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
    ["DMV & Baltimore", "dc-geographic"],
    ["schematic", "dc-schematic"],
    ["Tri-State Area", "ny-schematic"]
  ]) {
    if (action.includes(" ")) {
      await page.locator("#zone").click();
      await page.getByRole("menuitem", { name: action }).click();
    } else await page.locator("#" + action).click();
    await expect(page.locator("body")).toHaveAttribute("data-clicked", new RegExp("^" + expected + "-"));
    await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", new RegExp("^" + expected + "-"));
    await expect(page.locator('#viewport > [aria-hidden="true"]')).toHaveCount(3);
    await expect(page.locator('#viewport > [aria-hidden="true"]').first()).toHaveCSS("contain", "strict");
    await expect(page.locator("#map")).toHaveCSS("overflow", "visible");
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

test("keyboard selection starts a cold map without a pointer press", async ({ page }) => {
  const requests: string[] = [];
  await page.goto("/map/ny/#view=geographic");
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname.replace(/^\/atlas\/[a-f0-9]{24}/, "");
    if (path.startsWith("/zones/dc-")) requests.push(path);
  });
  await page.locator("#zone").press("Enter");
  await page.getByRole("menuitem", { name: "DMV & Baltimore" }).press("Enter");
  const map = page.locator("#map > svg");
  await expect(map).toHaveAttribute("data-sheet", /^dc-geographic-/);
  const id = await map.getAttribute("data-sheet");
  expect(requests).toEqual(
    expect.arrayContaining(["/zones/dc-index.json", "/zones/" + id + ".webp", "/zones/" + id + ".svg"])
  );
});

test("selecting the same pending city twice shares a single catalog", async ({ page }) => {
  const { wait, release } = holdRequest();
  let requests = 0;
  await page.route("**/dc-index.json", async (route) => {
    requests++;
    await wait;
    await route.continue();
  });
  await page.goto("/map/ny/");
  await choose(page, "DMV & Baltimore");
  await expect(page.locator("#preview img")).toBeVisible();
  await choose(page, "DMV & Baltimore");
  release();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
  expect(requests).toBe(1);
});

test("switching with a pin keeps the selected station and skips the unfiltered preview", async ({ page }) => {
  await page.goto("/map/ny/#station=0");
  const detail = page.locator("#detail h2");
  await expect(detail).toBeVisible();
  const station = await detail.innerText();
  const images: string[] = [];
  page.on("request", (request) => {
    if (/\d+(-dark)?\.webp$/.test(request.url())) images.push(request.url());
  });
  await page.locator("#geographic").click();
  await expect(page.locator('#map > svg[data-sheet^="ny-geographic-"] #pin')).toBeAttached();
  await expect(detail).toHaveText(station);
  expect(images).toEqual([]);
});

test("a failed cold catalog keeps the old city usable and allows a retry without a preview", async ({ page }) => {
  await page.route("**/dc-index.json", (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.route("**/dc-*.webp", (route) => route.abort());
  await page.goto("/map/ny/");
  await choose(page, "DMV & Baltimore");
  await expect(page.locator("#loading")).toContainText("Select it again to retry");
  await expect(page.locator("#loading")).toContainText("/zones/dc-index.json");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await expect(page.locator("#preview img")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
});

for (const [status, reason] of [
  [403, "Access denied"],
  [200, "Unexpected web page"]
] as const) {
  test(`an HTML response with HTTP ${status} identifies the failed drawing and keeps the previous city`, async ({
    page
  }) => {
    await page.route(
      "**/dc-schematic-*.svg",
      (route) =>
        route.fulfill({
          status,
          contentType: "text/html; charset=utf-8",
          body: "<title>Sign in to continue</title>"
        }),
      { times: 1 }
    );
    await page.goto("/map/ny/");
    await choose(page, "DMV & Baltimore");
    const notice = page.locator("#loading");
    await expect(notice).toContainText("Could not load DMV & Baltimore");
    await expect(notice).toContainText(`${reason} (HTTP ${status})`);
    await expect(notice.locator("code")).toHaveText(/\/zones\/dc-schematic-\d+\.svg$/);
    await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
    await choose(page, "DMV & Baltimore");
    await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
    await expect(notice).toBeHidden();
  });
}

test("a cold switch requests only the chosen city, without a catalog waterfall", async ({ page }) => {
  const requests: string[] = [];
  const { wait, release } = holdRequest();
  await page.route("**/zones/dc-*", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/atlas\/[a-f0-9]{24}/, "");
    requests.push(path);
    if (!path.endsWith(".webp")) await wait;
    await route.continue();
  });
  await page.goto("/map/ny/");
  await expect(page.locator("#viewport > div > svg")).toHaveCount(2);
  await page.locator("#zone").click();
  const destination = page.getByRole("menuitem", { name: "DMV & Baltimore" });
  await destination.hover();
  await destination.dispatchEvent("pointerdown", { button: 2 });
  expect(requests).toEqual([]);
  await page.mouse.down();
  await expect.poll(() => requests.length).toBe(3);
  await expect(page.locator("#preview img")).toHaveCount(0);
  await expect(page.locator("#zone")).toContainText("Tri-State Area");
  await page.mouse.up();
  const preview = page.locator("#preview img");
  await expect(preview).toBeVisible();
  await expect(page.locator("#zone")).toContainText("DMV & Baltimore");
  await expect(page.locator("#panel")).toBeHidden();
  await page.keyboard.press("/");
  await expect(page.locator("#searchbox")).toHaveAttribute("data-open", "false");
  await expect(page.locator("#header .actions")).toHaveJSProperty("inert", true);
  const path = (await preview.getAttribute("src"))!.replace(/^\/atlas\/[a-f0-9]{24}/, "").slice(0, -5);
  expect(path).toMatch(/^\/zones\/dc-schematic-\d+$/);
  await expect.poll(() => [...requests].sort()).toEqual(["/zones/dc-index.json", path + ".svg", path + ".webp"]);
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  release();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", path.split("/").at(-1)!);
  await expect(preview).toHaveCount(0);
  await expect(page.locator("#header .actions")).toHaveJSProperty("inert", false);
  expect(requests.filter((name) => name.endsWith(".svg") && name.includes("schematic"))).toHaveLength(1);
});

test("canceling a press aborts its drawing and a later keyboard choice starts fresh", async ({ page }) => {
  await page.goto("/map/ny/");
  await page.locator("#zone").click();
  const destination = page.getByRole("menuitem", { name: "DMV & Baltimore" });
  const { wait, release } = holdRequest();
  const pattern = "**/dc-schematic-*.svg";
  await page.route(
    pattern,
    async (route) => {
      await wait;
      await route.continue();
    },
    { times: 1 }
  );
  const drawing = page.waitForRequest(pattern);
  await destination.dispatchEvent("pointerdown", { button: 0 });
  const request = await drawing;
  const aborted = page.waitForEvent("requestfailed", (failed) => failed === request);
  await destination.dispatchEvent("pointercancel");
  release();
  await aborted;
  await expect(page.locator("#zone")).toContainText("Tri-State Area");
  await expect(page.locator("#preview img")).toHaveCount(0);
  await destination.press("Enter");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
});

test("reselecting the current city cancels an outstanding preview and drawing", async ({ page }) => {
  const { wait, release } = holdRequest();
  await page.route("**/dc-schematic-*.svg", async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto("/map/ny/");
  await choose(page, "DMV & Baltimore");
  await expect(page.locator("#preview img")).toBeVisible();
  await choose(page, "Tri-State Area");
  release();
  await expect(page.locator("#preview img")).toHaveCount(0);
  await expect(page.locator("#loading")).toBeHidden();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
});

test("a mode change while the other city loads supersedes its preview", async ({ page }) => {
  const { wait, release } = holdRequest();
  await page.route("**/dc-index.json", async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto("/map/ny/");
  await choose(page, "DMV & Baltimore");
  await expect(page.locator("#preview img")).toBeVisible();
  await page.locator("#geographic").click();
  await expect(page.locator("#preview img")).toHaveCount(0);
  release();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-geographic-/);
  await page.locator("#schematic").click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^dc-schematic-/);
});

test("an unprepared projection shows a temporary map while sharing the pending SVG", async ({ page }) => {
  const { wait, release } = holdRequest();
  let requests = 0;
  const pattern = "**/ny-geographic-*.svg";
  await page.route(pattern, async (route) => {
    requests++;
    await wait;
    await route.continue();
  });
  const started = page.waitForRequest(pattern);
  await page.goto("/map/ny/");
  await started;
  await page.locator("#geographic").click();
  await expect(page.locator("#preview img")).toBeVisible();
  release();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(page.locator("#preview img")).toHaveCount(0);
  expect(requests).toBe(1);
});

test("closing the mobile zone menu does not restyle the atlas", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await visitBoth(page);
  const artwork = page.locator("#viewport > div > svg");
  await page.locator("#zone").click();
  const destination = page.getByRole("menuitem", { name: "DMV & Baltimore" });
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
