// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { test, expect, mapURL, type Page } from "./fixtures";

async function holdRequest(page: Page, pattern: string) {
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route(pattern, async (route) => {
    await paused;
    await route.continue();
  });
  return resume;
}

test("the first paint and map preview need only the document", async ({ page }) => {
  // Hold the application indefinitely. A time limit on FCP here would
  // measure runner load as well as the work needed for the first frame.
  const startApp = await holdRequest(page, "**/assets/index-*.js");
  await page.goto("/map/ny/", { waitUntil: "commit" });
  await expect(page.locator("#home")).toBeVisible();
  await expect(page.locator("#panel")).toBeVisible();
  await expect(page.locator("#map > svg")).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
  await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(0);
  // Vite must resolve the preload and the CSS to one fingerprinted asset.
  const font = await page.locator('link[rel="preload"][as="font"]').getAttribute("href");
  expect(font).toMatch(/^\/assets\/inter-.*\.woff2$/);
  expect(await page.locator("head style").textContent()).toContain(font);
  await expect(page.locator('link[rel="modulepreload"][href^="/assets/ui-"]')).toHaveCount(1);
  startApp();
  await expect(page.locator("#map[data-ready]")).toBeVisible();
});

test("legacy map bookmarks keep the saved region, view and selection after a reload", async ({ page }) => {
  await page.goto("/");
  await page.goto("/map/ny/?from=bookmark#z=dc&view=geographic&labels=0&line=metro-silver");
  await expect(page).toHaveURL(mapURL("dc", "geographic"));
  await expect(page.locator("#detail h2")).toHaveText("Silver Line");
  const saved = new URL(page.url());
  expect(saved.search).toBe("?from=bookmark");
  const params = new URLSearchParams(saved.hash.slice(1));
  expect(params.get("labels")).toBe("0");
  expect(params.get("line")).toBe("metro-silver");
  await page.reload();
  await expect(page.locator('#map[data-ready] > svg[data-sheet^="dc-geographic-"]')).toBeVisible();
  await expect(page.locator("#detail h2")).toHaveText("Silver Line");
  await expect(page).toHaveURL(mapURL("dc", "geographic"));
  await page.goBack();
  await expect(page).toHaveURL("/");
});

// Pause each stage of a real reload. Checking only the settled DOM misses
// a stale preview both before the module runs and while the SVG is in flight.
for (const [zone, view] of [
  ["ny", "geographic"],
  ["dc", "schematic"],
  ["dc", "geographic"]
]) {
  test(`reloading ${zone} ${view} only paints the requested map`, async ({ page }) => {
    const sheet = page.locator(`#map > svg[data-sheet^="${zone}-${view}-"]`);
    await page.goto(`/map/${zone}/#view=${view}`);
    await expect(sheet).toBeVisible();
    await expect(page.locator("#map[data-ready]")).toBeVisible();

    const startApp = await holdRequest(page, "**/assets/index-*.js");
    const showDrawing = await holdRequest(page, `**/zones/${zone}-${view}-*.svg`);
    await page.reload({ waitUntil: "commit" });
    const preview = page.locator(`#map > svg[data-sheet^="${zone}-schematic-"]`);
    await expect(preview).toBeAttached();
    if (view === "schematic") {
      // Each region now has a matching server-rendered schematic, including
      // when a visitor reloads after switching away from the original city.
      await expect(preview).toBeVisible();
      await expect(page.locator("#zone")).toHaveText("DMV & Baltimore");
      startApp();
      showDrawing();
      await expect(page.locator("#map[data-ready]")).toBeVisible();
      return;
    }
    await expect(preview).toBeHidden();
    await expect(page.locator("#modes")).toBeHidden();
    await expect(page.locator("#zone")).toBeHidden();
    await expect(page.locator("#panel")).toBeHidden();

    startApp();
    await expect(page.locator("#map[data-ready]")).toBeVisible();
    await expect(page.locator("#" + view)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#loading")).toBeVisible();
    await expect(preview).toBeHidden();

    showDrawing();
    await expect(sheet).toBeVisible();
    await expect(page.locator("#loading")).toBeHidden();
  });
}

test("reversing a zoom cancels an in-flight drawing without a retry banner", async ({ page }) => {
  await page.goto("/map/ny/#s=1030&lon=0.8&lat=0.5");
  const sheet = page.locator("#map[data-ready] > svg");
  await expect(sheet).toHaveAttribute("data-sheet", "ny-schematic-1030");
  const drawing = "**/ny-schematic-1650.svg";
  const release = await holdRequest(page, drawing);
  const pending = page.waitForRequest(drawing);
  await page.keyboard.press("+");
  const request = await pending;

  // Wait for the reverse gesture to reach the viewer before letting the
  // response through. The discarded download must not report a load error.
  const canceled = page.waitForEvent("requestfailed", (failed) => failed === request);
  await page.keyboard.press("-");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  release();
  await canceled;
  await expect.poll(() => page.locator("#map").evaluate((layer) => layer.style.transform)).toBe("");
  await expect(sheet).toHaveAttribute("data-sheet", "ny-schematic-1030");
  await expect(page.locator("#loading")).toBeHidden();
});

// Start shared links on a fresh page. A viewer that is already open
// periodically saves its own position to the URL fragment.
test("zoom caps apply to shared links, keyboard, wheel, and both projections", async ({ page }) => {
  const zoom = () => Number(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("s"));
  await page.goto("/map/ny/#z=ny&view=schematic&lon=0.61&lat=0.57&s=43000");
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await expect(page).toHaveURL(mapURL("ny", "schematic"));
  await expect.poll(zoom).toBe(4400);
  await expect(page.locator("#in")).toBeDisabled();
  await page.keyboard.press("+");
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, -1600);
  await page.waitForTimeout(200);
  expect(zoom()).toBe(4400);
  await page.locator("#out").click();
  await expect(page.locator("#in")).toBeEnabled();
  await page.locator("#geographic").click();
  await expect(page.locator('#map svg[data-sheet^="ny-geographic"]')).toHaveCount(1);
  for (let i = 0; i < 9; i++) await page.keyboard.press("+");
  await expect(page.locator("#in")).toBeDisabled();
  await expect.poll(zoom).toBe(11800);
});

test("selecting an outside stripe lists the entire visible Hudson corridor", async ({ page }) => {
  await page.goto("/map/ny/#view=schematic&lon=0.68&lat=0.57&s=2700");
  const sheet = page.locator('#map svg[data-sheet="ny-schematic-2700"]');
  await expect(sheet).toBeVisible();
  const stripe = sheet.locator('#targets [data-services~="njt-2"][data-corridor~="amtrak-40751"]');
  // Pick an unobstructed point between Secaucus and New York Penn.
  const point = await stripe.evaluateAll((paths: SVGPathElement[]) => {
    const p = paths.reduce((a, b) => (a.getTotalLength() > b.getTotalLength() ? a : b));
    const { x, y } = p.getPointAtLength(p.getTotalLength() / 2).matrixTransform(p.getScreenCTM()!);
    return { x, y };
  });
  const details = page.locator("#detail");
  await page.mouse.click(point.x, point.y);
  await expect(details).toContainText("Northeast Regional");
  await expect(details).toContainText("NJ Transit");
  await page.getByRole("button", { name: "Close details" }).click();
  await page.getByRole("button", { name: "Hide Amtrak" }).click();
  await page.mouse.click(point.x, point.y);
  await expect(details).toContainText("6 nearby services");
  await expect(details).not.toContainText("Amtrak");
});

test("Back retraces a station and line to the Hamilton–Trenton corridor", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 610 });
  await page.goto("/map/ny/#view=schematic&lon=0.1&lat=0.985&s=2700");
  const sheet = page.locator("#map[data-ready] > svg");
  await expect(sheet).toHaveAttribute("data-sheet", "ny-schematic-2700");
  // The stripe continues well past Hamilton. Click halfway between the two
  // station markers so the hit test selects this specific stretch of track.
  const point = await sheet.locator('g[data-st="352"], g[data-st="353"]').evaluateAll(([a, b]: SVGGElement[]) => {
    const start = new DOMPoint().matrixTransform(a.getScreenCTM()!);
    const end = new DOMPoint().matrixTransform(b.getScreenCTM()!);
    return { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  });
  await page.mouse.click(point.x, point.y);
  const card = page.locator("#detail");
  const heading = card.locator("h2");
  const services = card.locator(".serviceGroup button");
  await expect(heading).toHaveText("Lines here");
  await expect(card.locator(".serviceGroup .subhead")).toHaveText(["Amtrak", "NJ Transit"]);
  const corridor = await services.allTextContents();
  expect(corridor).toContain("Northeast Corridor");
  expect(corridor).not.toContain("Empire Service");
  const original = page.url();
  const offset = await card.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(offset).toBeGreaterThan(0);
  await card.getByRole("button", { name: "Northeast Regional" }).click();
  await expect(heading).toHaveText("Northeast Regional");
  await card.getByRole("button", { name: "Trenton", exact: true }).click();
  await expect(heading).toHaveText("Trenton");
  await card.locator(".back").click();
  await expect(heading).toHaveText("Northeast Regional");
  await expect(sheet.locator('#selection[data-service="amtrak-88"]')).toBeVisible();
  await card.locator(".back").click();
  await expect(heading).toHaveText("Lines here");
  await expect(services).toHaveText(corridor);
  await expect(card.locator(".back")).toHaveCount(0);
  await expect(card).toHaveJSProperty("scrollTop", offset);
  await expect(page).toHaveURL(original);
  await expect(sheet).toHaveAttribute("data-sheet", "ny-schematic-2700");
  await expect(sheet.locator("#selection, #pin")).toHaveCount(0);
});

// Root bookmarks pass through the directory. Direct links reach the viewer first.
for (const path of ["/", "/map/dc/"]) {
  test(`a forged zone on ${path} cannot request a different catalog`, async ({ page }) => {
    const catalogs: string[] = [];
    await page.route("**/*.json", async (route) => {
      catalogs.push(new URL(route.request().url()).pathname.replace(/^\/atlas\/[a-f0-9]{24}/, ""));
      await route.fulfill({ status: 503, body: "Unavailable" });
    });
    await page.goto(path + "#z=../../unknown");
    await expect(page.locator("#loading")).toContainText("File unavailable (HTTP 503)");
    await expect(page.locator("#loading")).toContainText("Reload to retry.");
    expect(catalogs).toEqual(["/zones/ny-index.json"]);
  });
}

test("a proxy denial identifies the requested file without exposing the block page", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route(
    "**/ny-index.json",
    (route) =>
      route.fulfill({
        status: 403,
        contentType: "text/html; charset=utf-8",
        body: "<h1>Private gateway details</h1><a href='/request'>Request access</a>"
      }),
    { times: 1 }
  );
  await page.goto("/map/ny/");
  const notice = page.getByRole("status");
  await expect(notice).toContainText("Access denied (HTTP 403)");
  await expect(notice).toContainText("network filter");
  await expect(notice).toContainText("administrator");
  const locationOrigin = new URL(page.url()).origin;
  await expect(notice.locator("code")).toHaveText(
    new RegExp("^" + locationOrigin + "/atlas/[a-f0-9]{24}/zones/ny-index[.]json$")
  );
  await expect(notice).not.toContainText("Private gateway details");
  await expect(notice.locator("a")).toHaveCount(0);
  await expect(notice).toBeInViewport({ ratio: 1 });
  expect(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await expect(notice).toBeHidden();
});

test("a request rejected by the browser has no invented status or specific culprit", async ({ page }) => {
  await page.route("**/ny-index.json", (route) => route.abort("blockedbyclient"));
  await page.goto("/map/ny/");
  const notice = page.locator("#loading");
  await expect(notice).toContainText("No response received");
  await expect(notice).toContainText("/zones/ny-index.json");
  await expect(notice).not.toContainText(/HTTP |Cloudflare|Access denied/);

  // A gateway can also return 204 on reload. Chromium then keeps the
  // original document, which must still offer another attempt.
  await page.route("**/map/ny/", (route) => route.fulfill({ status: 204 }), { times: 1 });
  const response = page.waitForResponse("**/map/ny/", { timeout: 5000 });
  const retry = notice.getByRole("button", { name: "Try again" });
  await retry.click();
  expect((await response).status()).toBe(204);
  await expect(retry).toBeEnabled();
});

test("a valid catalog still loads when an intermediary strips the content type", async ({ page }) => {
  await page.route("**/ny-index.json", async (route) => {
    const catalog = await route.fetch();
    await route.fulfill({ body: await catalog.body() });
  });
  await page.goto("/map/ny/");
  await expect(page.locator("#map[data-ready] > svg")).toBeVisible();
  await expect(page.locator("#loading")).toBeHidden();
});

test("a blocked entry module leaves a reload action on the static preview", async ({ page }) => {
  await page.route("**/assets/index-*.js", (route) => route.abort("blockedbyclient"), { times: 1 });
  await page.goto("/map/dc/#view=geographic");
  const notice = page.getByRole("status");
  await expect(notice).toContainText("Could not start Railmap");
  await expect(notice.locator("code")).toHaveText(/\/assets\/index-[\w-]+\.js$/);
  await expect(notice).not.toContainText("HTTP");
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator('#map[data-ready] > svg[data-sheet^="dc-geographic-"]')).toBeVisible();
  await expect(notice).toBeHidden();
});

test("a late catalog cannot clear a controls module failure", async ({ page }) => {
  const release = await holdRequest(page, "**/ny-index.json");
  await page.route("**/assets/ui-*.js", (route) => route.fulfill({ status: 403, body: "Private details" }));
  await page.goto("/map/ny/");
  const notice = page.getByRole("status");
  await expect(notice).toContainText("Could not load the map controls");
  await expect(notice.locator("code")).toHaveText(/\/assets\/ui-[\w-]+\.js$/);
  const finished = page.waitForEvent("requestfinished", (request) => request.url().endsWith("ny-index.json"));
  release();
  await finished;
  await page.waitForLoadState("networkidle");
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText(/HTTP|Private details/);
  await expect(page.locator("#map[data-ready]")).toHaveCount(0);
});

test("malformed catalogs show the requested URL without quoting the parser input", async ({ page }) => {
  await page.route(
    "**/ny-index.json",
    (route) => route.fulfill({ contentType: "application/json", body: "Private gateway message" }),
    { times: 1 }
  );
  await page.goto("/map/ny/");
  const notice = page.getByRole("status");
  await expect(notice).toContainText("Invalid or incomplete file");
  await expect(notice.locator("code")).toHaveText(/\/zones\/ny-index\.json$/);
  await expect(notice).not.toContainText("Private gateway");
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await expect(notice).toBeHidden();
});
