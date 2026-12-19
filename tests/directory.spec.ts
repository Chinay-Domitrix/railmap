// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { test, expect, mapURL } from "./fixtures";
import registry from "../public/zones/index.json" with { type: "json" };

const regions = [...registry].sort((a, b) => b.averageDailyRidership - a.averageDailyRidership);

test("the home page lists every region without loading the viewer or a station catalog", async ({ page }) => {
  const resources: string[] = [];
  page.on("request", (request) => resources.push(new URL(request.url()).pathname));
  await page.goto("/");
  const hero = page.getByRole("banner");
  const heading = hero.getByRole("heading", { level: 1, name: "Railmap", exact: true });
  await expect(heading.locator("img")).toHaveAttribute("src", "/railmap.svg");
  const github = hero.getByRole("link", { name: "Railmap on GitHub" });
  await expect(github).toHaveAttribute("href", "https://github.com/Chinay-Domitrix/railmap");
  await expect(github.locator("svg")).toBeVisible();
  await expect(github).toHaveText("");
  await expect(page.locator("li h3")).toHaveText(regions.map((region) => region.name));
  await expect(page.getByRole("link", { name: /Tri-State Area New York/ })).toContainText("9 networks · 943 stations");
  await expect(page.getByRole("link", { name: /Oʻahu Honolulu/ })).toContainText("1 network · 13 stations");
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByRole("link", { name: "Railmap source code (AGPLv3)" })).toHaveAttribute(
    "href",
    "https://github.com/Chinay-Domitrix/railmap#license"
  );
  await expect(footer.getByRole("link", { name: "Some map data © OpenStreetMap contributors" })).toHaveAttribute(
    "href",
    "https://www.openstreetmap.org/copyright"
  );
  expect(resources.filter((path) => /-index\.json$|^\/assets\/(?:ui|index)-|^\/zones\/.*\.svg$/.test(path))).toEqual(
    []
  );
  await expect(page).toHaveURL("/");
});

test("search matches regions, alternative names and network names without changing the ranking", async ({ page }) => {
  await page.goto("/");
  const input = page.getByRole("searchbox");
  const found = page.locator("li:visible h3");
  await page.keyboard.press("Control+/");
  await page.keyboard.press("Alt+/");
  await page.keyboard.press("Meta+/");
  await expect(input).not.toBeFocused();
  await page.keyboard.press("/");
  await expect(input).toBeFocused();
  await page.keyboard.press("/");
  await expect(input).toHaveValue("/");
  await input.fill("  SAN FRANCISCO ");
  await expect(found).toHaveText(["Bay Area"]);
  await input.fill("baltimore");
  await expect(found).toHaveText(["DMV & Baltimore"]);
  await input.fill("metrorail");
  await expect(found).toHaveText(["DMV & Baltimore", "South Florida"]);
  await expect(page.locator("#count")).toHaveText("2");
  await input.fill("No such network");
  await expect(page.getByText("No matching regions")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(input).toBeFocused();
  await expect(found).toHaveCount(regions.length);
});

test("former region names and unaccented spellings still find the same map", async ({ page }) => {
  await page.goto("/");
  const search = page.getByRole("searchbox");
  for (const [query, id] of [
    ["New York Metro", "ny"],
    ["Washington, DC", "dc"],
    ["Boston", "bos"],
    ["Chicago", "chi"],
    ["SF Bay Area", "sf"],
    ["Philadelphia", "phl"],
    ["Santo Domingo", "do"],
    ["Los Angeles", "la"],
    ["Atlanta", "atl"],
    ["Miami", "mia"],
    ["San Juan", "sju"],
    ["Cleveland", "cle"],
    ["Honolulu", "hon"],
    ["Area Metro", "sju"],
    ["Oahu", "hon"]
  ]) {
    await search.fill(query);
    await expect(page.locator("li:visible a"), query).toHaveAttribute("href", `/map/${id}/`);
  }
});

test("changing projection updates filtered links in place without adding browser history", async ({ page }) => {
  await page.goto("/?source=atlas");
  const history = await page.evaluate(() => window.history.length);
  await page.getByRole("searchbox").fill("BART");
  const result = page.locator("li:visible a");
  await expect(result).toContainText("Bay Area");
  await page.getByRole("radio", { name: "Geographic" }).check();
  await expect(page).toHaveURL("/?source=atlas&view=geographic");
  await expect(result).toHaveAttribute("href", "/map/sf/#view=geographic");
  await expect(result.locator("img")).toHaveAttribute("src", "/zones/sf-geographic-card.webp");
  await page.getByRole("radio", { name: "Schematic" }).check();
  await expect(page).toHaveURL("/?source=atlas");
  await expect(result).toHaveAttribute("href", "/map/sf/");
  await expect(result.locator("img")).toHaveAttribute("src", "/zones/sf-schematic-card.webp");
  expect(await page.evaluate(() => window.history.length)).toBe(history);
});

test("both styles have usable previews and open the selected region with the right projection", async ({ page }) => {
  await page.goto("/");
  for (const style of ["Geographic", "Schematic"]) {
    await page.getByRole("radio", { name: style }).check();
    const mode = style.toLowerCase();
    await expect(page.locator("li img").first()).toHaveAttribute("src", "/zones/ny-" + mode + "-card.webp");
    for (const card of await page.locator("li").all()) {
      await card.scrollIntoViewIfNeeded();
      await card.locator("img").evaluate((image: HTMLImageElement) => image.decode());
    }
    await page.getByRole("link", { name: /Boston/ }).click();
    await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", new RegExp("^bos-" + mode));
    await expect(page).toHaveURL(mapURL("bos", mode));
    await page.getByRole("link", { name: "Railmap home" }).click();
    await expect(page.getByRole("radio", { name: style })).toBeChecked();
  }
});

test("mobile cards follow the system palette and a saved override, even after returning from a map", async ({
  page
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const hero = page.getByRole("banner");
  for (const width of [320, 390, 680, 681, 768, 1024]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(hero.getByRole("heading")).toBeInViewport({ ratio: 1 });
    await expect(hero.getByRole("link", { name: "Railmap on GitHub" })).toBeInViewport({ ratio: 1 });
    await expect(hero.getByLabel("Appearance")).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("searchbox")).toBeInViewport({ ratio: 1 });
  }
  const image = page.locator("li img").first();
  const current = () => image.evaluate((element: HTMLImageElement) => element.currentSrc);
  await expect.poll(current).toContain("ny-schematic-card-dark.webp");
  const appearance = page.getByLabel("Appearance");
  await appearance.selectOption("light");
  await expect.poll(current).toContain("ny-schematic-card.webp");
  await page.getByRole("link", { name: /DMV & Baltimore/ }).click();
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^dc-schematic/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.goBack();
  await expect(appearance).toHaveValue("light");
  await appearance.selectOption("system");
  await expect.poll(current).toContain("ny-schematic-card-dark.webp");
});

test("when storage is blocked, the directory still supports theme changes and native links", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked");
      }
    })
  );
  await page.goto("/");
  await page.getByLabel("Appearance").selectOption("dark");
  await expect(page.getByRole("banner")).toHaveCSS("background-color", "rgb(27, 48, 69)");
  await page.getByRole("link", { name: /Chicago/ }).click();
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^chi-schematic/);
});

test("a legacy region-only bookmark redirects straight to the map path", async ({ page }) => {
  // Inspect the redirect before the viewer writes the default camera.
  await page.route("**/assets/index-*.js", (route) => route.abort());
  await page.goto("/?from=bookmark#z=dc");
  await expect(page).toHaveURL("/map/dc/?from=bookmark");
});

test("legacy station and region links resolve on first load and on a fragment change", async ({ page }) => {
  await page.goto("/#station=4");
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  await page.goto("/?from=bookmark");
  await page.evaluate(() => {
    location.hash = "z=dc&view=geographic&hour=8";
  });
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^dc-geographic/);
  await expect(page).toHaveURL(mapURL("dc", "geographic"));
  const url = new URL(page.url());
  expect(url.search).toBe("?from=bookmark");
  expect(new URLSearchParams(url.hash.slice(1)).get("hour")).toBe("8");
});

test("region links and the matching static sheet work with JavaScript disabled", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
  try {
    await page.goto("/");
    await expect(page.locator("li a")).toHaveCount(regions.length);
    await page.getByRole("link", { name: /Delaware Valley/ }).click();
    await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", "phl-schematic-555");
    await expect(page.locator("#zone")).toHaveText("Delaware Valley");
    await expect(page).toHaveTitle("Railmap — Delaware Valley");
  } finally {
    await page.close();
  }
});
