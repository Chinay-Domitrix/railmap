// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Interactions with the live SVG, including pointer capture and failed asset loads. */
import { test, expect, type Page } from "./fixtures";

const param = (page: Page, name: string) => new URLSearchParams(new URL(page.url()).hash.slice(1)).get(name);
const scale = (page: Page) => Number(param(page, "s"));
async function openMap(page: Page, hash = "") {
  await page.goto("/map/ny/" + hash);
  await expect(page.locator("#map[data-ready] > svg")).toBeVisible();
}

/** Find empty map space outside the panel, using the same hit targets as a real pointer. */
async function clickBlankMap(page: Page) {
  const point = await page.evaluate(() => {
    const x = innerWidth - 12;
    for (let y = 90; y < innerHeight - 30; y += 10) {
      const element = document.elementFromPoint(x, y);
      if (element?.closest("#map") && !element.closest("[data-route],[data-st]")) return { x, y };
    }
    throw new Error("No blank space beside the panel");
  });
  await page.mouse.click(point.x, point.y);
}

test("returning to either map reuses its parsed sheet and current filters offline", async ({ page }) => {
  await openMap(page);
  const map = page.locator("#map > svg");
  const schematic = await map.elementHandle();
  await page.locator("#geographic").click();
  await expect(map).toHaveAttribute("data-sheet", /^ny-geographic-/);
  const geographic = await map.elementHandle();
  await page.getByRole("switch", { name: "Station labels" }).click();
  const requests: string[] = [];
  await page.route("**/zones/*.svg", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  for (const [mode, original] of [
    ["schematic", schematic],
    ["geographic", geographic]
  ] as const) {
    await page.locator("#" + mode).click();
    await expect.poll(() => original.evaluate((node) => node === document.querySelector("#map > svg"))).toBe(true);
    await expect(map.locator("text[data-st]:visible")).toHaveCount(0);
    await expect(page.locator("#loading")).toBeHidden();
  }
  expect(requests).toEqual([]);
});

test("a selected service survives repeat projection changes without fetching its artwork again", async ({ page }) => {
  await openMap(page, "#line=subway-G");
  const selection = (mode: string) => page.locator(`#map > svg[data-sheet^="ny-${mode}-"] #selection`);
  await expect(selection("schematic")).toHaveAttribute("data-service", "subway-G");
  await page.locator("#geographic").click();
  await expect(selection("geographic")).toHaveAttribute("data-service", "subway-G");
  await page.route("**/zones/*.svg", (route) => route.abort());
  for (const mode of ["schematic", "geographic"]) {
    await page.locator("#" + mode).click();
    await expect(selection(mode)).toHaveAttribute("data-service", "subway-G");
  }
});

test("search ranks aliases, street names, operators and train codes and releases focus on Tab", async ({ page }) => {
  await openMap(page);
  const input = page.getByRole("combobox");
  await input.click();
  const first = page.getByRole("option").first();
  await expect(page.getByRole("group", { name: "Major stations" })).toBeVisible();
  await input.fill("Moynihan");
  await expect(first).toContainText("Penn Station");
  await input.fill("34th Street Penn Station");
  await expect(first).toHaveAccessibleName(/34 St-Penn Station.*NYC Subway/);
  await input.fill("PATH");
  await expect(first).toContainText("PATH");
  await input.press("Tab");
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(page.locator("#info")).toBeFocused();
  await page.keyboard.press("/");
  for (const phrase of ["G train", "subway G", "G"]) {
    await input.fill(phrase);
    await expect(first).toHaveAccessibleName(/G · Brooklyn-Queens Crosstown/);
  }
  await input.press("Enter");
  await expect(page.locator("#detail h2")).toContainText("Brooklyn-Queens Crosstown");
  await expect(input).toHaveValue("");
});

test("Newark Penn has inset dividers between operators and none between their routes", async ({ page }) => {
  await openMap(page, "#station=363");
  await expect(page.locator("#detail h2")).toHaveText("Newark Penn");
  const groups = page.locator("#detail .serviceGroup");
  await expect(groups.locator(".subhead")).toHaveText(["Amtrak", "NJ Transit", "NJ Transit Light Rail", "PATH"]);
  const dividers = await groups.evaluateAll((items) =>
    items.map((group) => {
      const line = getComputedStyle(group, "::before");
      return [line.borderTopWidth, line.marginLeft, line.marginRight];
    })
  );
  expect(dividers[0][0]).toBe("0px");
  for (const divider of dividers.slice(1)) expect(divider).toEqual(["1px", "10px", "10px"]);
  const routes = groups.getByRole("button");
  expect(
    await routes.evaluateAll((buttons) =>
      buttons.every((button) => getComputedStyle(button, "::before").content === "none")
    )
  ).toBe(true);
});

test("pan, drag, and double-click update the camera without selecting a station", async ({ page }) => {
  await openMap(page);
  const initial = scale(page);
  await page.locator("#in").click();
  await expect.poll(() => scale(page)).toBeGreaterThan(initial);
  const start = Number(param(page, "lon"));
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => Number(param(page, "lon"))).toBeGreaterThan(start);
  const east = Number(param(page, "lon"));
  await page.mouse.move(700, 400);
  await page.mouse.down();
  await page.mouse.move(701, 401);
  await page.mouse.move(820, 450, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => Number(param(page, "lon"))).toBeLessThan(east);
  const before = scale(page);
  await page.locator("#map").dispatchEvent("dblclick", { clientX: 650, clientY: 450 });
  await expect.poll(() => scale(page)).toBeGreaterThan(before);
  await expect(page.locator("#detail")).toBeHidden();
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Tri-State Area" }).click();
  await expect.poll(() => scale(page)).toBe(initial);
});

test("one finger can hold the second tap before dragging up to zoom out", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page, "#view=geographic&lon=-73.977056&lat=40.752998&s=4400");
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  // Control both the native event timestamps and the viewer's timers.
  // A busy runner can otherwise stretch the first tap into a long press.
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  const finger = async (type: "touchStart" | "touchMove" | "touchEnd", ms: number, y?: number) => {
    await page.clock.runFor(ms);
    await session.send("Input.dispatchTouchEvent", {
      type,
      timestamp: (await page.evaluate(() => Date.now())) / 1000,
      touchPoints: y === undefined ? [] : [{ x: 192, y }]
    });
  };
  await finger("touchStart", 10, 420);
  await finger("touchEnd", 60);
  await finger("touchStart", 80, 420);
  // Holding the second contact beyond the tap window must not open a card.
  await finger("touchMove", 350, 280);
  await finger("touchEnd", 40);
  await page.clock.runFor(250);
  expect(scale(page)).toBe(2200);
  await expect(page.locator("#viewport")).not.toHaveClass(/dragging/);
  await expect(page.locator("#detail")).toBeHidden();
});

test("two touch points zoom around the midpoint and release capture", async ({ page, context }) => {
  await openMap(page);
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  const before = scale(page);
  const sheet = page.locator("#map > svg");
  const original = await sheet.getAttribute("viewBox");
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", points: number[]) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((x, id) => ({ x, y: 380, id })) });
  await touch("touchStart", [600, 800]);
  await touch("touchMove", [500, 900]);
  // Slow touch delivery and a deliberate pause look alike. Neither ends
  // the pinch while the browser still has the fingers down.
  await page.clock.runFor(350);
  expect(await sheet.getAttribute("viewBox")).toBe(original);
  expect(await page.locator("#map").evaluate((layer) => layer.style.transform)).toContain("scale(");
  await touch("touchEnd", []);
  await page.clock.runFor(250);
  await expect(sheet).not.toHaveAttribute("viewBox", original!);
  expect(await page.locator("#map").evaluate((layer) => layer.style.transform)).toBe("");
  await expect.poll(() => scale(page)).toBeGreaterThan(before);
  await expect(page.locator("#viewport")).not.toHaveClass(/dragging/);
  await expect(page.locator("#detail")).toBeHidden();
});

test("reset restores filters, search can be cleared, and the zone menu opens About", async ({ page }) => {
  await openMap(page);
  await page.getByRole("button", { name: "Hide Amtrak" }).click();
  await page.getByRole("button", { name: "Show Amtrak" }).click();
  await page.getByRole("switch", { name: "Station labels" }).click();
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Reset map and filters" }).click();
  await expect(page.getByRole("switch", { name: "Station labels" })).toBeChecked();
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("Jamaica");
  await page.locator("#clear").click();
  await expect(page.getByRole("combobox")).toHaveValue("");
  await page.locator("#clear").click();
  await expect(page.locator("#clear")).toBeHidden();
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "About this map" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("failed sheet requests give a retry message and never replace the previous map", async ({ page }) => {
  await page.route("**/zones/ny-geographic-*.svg", (route) => route.fulfill({ status: 503 }));
  await openMap(page);
  await page.locator("#geographic").click();
  await expect(page.locator("#loading")).toContainText("Move the map to retry");
  await expect(page.locator("#loading")).toContainText("HTTP 503");
  await expect(page.locator("#loading code")).toHaveText(/\/zones\/ny-geographic-\d+\.svg$/);
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await page.unroute("**/zones/ny-geographic-*.svg");
  await page.mouse.move(680, 410);
  await page.mouse.wheel(0, -70);
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(page.locator("#loading")).toBeHidden();
});

test("a challenged line reports the verification step and clears on close", async ({ page }) => {
  await page.route("**/ny-schematic-line-subway-G.svg", (route) =>
    route.fulfill({
      status: 403,
      headers: { "cf-mitigated": "challenge" },
      contentType: "text/html",
      body: "<title>Challenge</title>"
    })
  );
  await openMap(page, "#line=subway-G");
  const notice = page.locator("#loading");
  await expect(notice).toContainText("Verification required (HTTP 403)");
  await expect(notice).toContainText("Cloudflare security check");
  await expect(notice).toContainText("/zones/ny-schematic-line-subway-G.svg");
  await page.locator("#detail .close").click();
  await expect(notice).toBeHidden();
});

test("failed viewport export preserves choices and displays a retryable error", async ({ page }) => {
  await openMap(page);
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  await page.getByRole("radio", { name: "JPEG", exact: true }).click();
  await page.getByRole("slider").press("Home");
  await expect(page.locator("output")).toHaveText("10%");
  await page.getByRole("checkbox").click();
  await page.route("**/*.woff2", (route) => route.fulfill({ status: 503 }));
  await page.getByRole("button", { name: "Download JPEG" }).click();
  await expect(page.locator("#error")).toContainText("Could not export");
  await expect(page.locator("#error")).toContainText("HTTP 503");
  await expect(page.locator("#error")).toContainText(".woff2");
  await expect(page.getByRole("button", { name: "Download JPEG" })).toBeEnabled();
  await page.route("**/*.woff2", (route) => route.abort("blockedbyclient"));
  await page.getByRole("button", { name: "Download JPEG" }).click();
  await expect(page.locator("#error")).toContainText("No response received");
  await expect(page.locator("#error")).not.toContainText("HTTP 503");
});

test("line focus respects hidden labels and nearby stops navigate to another station", async ({ page }) => {
  await openMap(page, "#line=subway-G&labels=0&s=555&lon=0.85&lat=0.6");
  await expect(page.locator("#selection [data-caption]").first()).toHaveAttribute("display", "none");
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("Grand Central");
  await page.getByRole("option").first().click();
  await page.locator("#detail .subhead").filter({ hasText: "Nearby stops" }).locator("+ button").first().click();
  await expect(page.locator("#detail h2")).toHaveText("Grand Central-42 St");
  // The station card updates before the enlarged overview gives way to the
  // detailed sheet. A point on a marker can become empty during that swap.
  await expect(page.locator('#map > svg[data-sheet="ny-schematic-4400"] #pin')).toBeAttached();
  await page.locator("#map").dispatchEvent("pointerleave");
  await clickBlankMap(page);
  await expect(page.locator("#detail")).toBeHidden();
});

test("mobile layers close on Escape and a tap away from the map targets", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  await page.locator("#layers").click();
  await expect(page.locator("#layerBody")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#layerBody")).toBeHidden();
  await page.locator("#layers").click();
  await clickBlankMap(page);
  await expect(page.locator("#layerBody")).toBeHidden();
});

test("an isolated stripe opens the service without a corridor chooser", async ({ page }) => {
  await openMap(page, "#networks=sir");
  await page.locator("#fit").click();
  const stripe = page.locator('#map #targets [data-route="subway-SI"]').first();
  await expect(stripe).toBeAttached();
  await expect.poll(() => scale(page)).toBeLessThan(600);
  const point = await stripe.evaluate((track: SVGPathElement) => {
    for (let at = 1; at < track.getTotalLength(); at += 2) {
      const { x, y } = track.getPointAtLength(at).matrixTransform(track.getScreenCTM()!);
      if (document.elementFromPoint(x, y)?.closest("[data-route]") === track) return { x, y };
    }
    throw new Error("No unobstructed track");
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.locator("#detail .stopSequence").first()).toBeVisible();
  await expect(page.locator("#detail")).toContainText("Tottenville");
});

test("the viewer rejects an empty catalog before displaying zoom controls", async ({ page }) => {
  await page.route("**/ny-index.json", async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    catalog.schematic.levels = [];
    await route.fulfill({ response, json: catalog });
  });
  await page.goto("/map/ny/");
  await expect(page.locator("#loading")).toContainText("Could not load the map");
  await expect(page.locator("#map[data-ready]")).toHaveCount(0);
});

test("adding the map key drops a raster size that exceeds the memory limit", async ({ page }) => {
  // The bare map fits at 4×, but the extra rows for the key push the
  // result above the 16-megapixel limit. Never allocate that larger canvas.
  await page.setViewportSize({ width: 1200, height: 865 });
  await openMap(page);
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  await page.getByRole("radio", { name: "PNG", exact: true }).click();
  const key = page.getByRole("checkbox");
  const size = page.locator("#exporter select");
  await key.click();
  await size.selectOption("4");
  await expect(size).toHaveValue("4");
  await key.click();
  await expect(size).toHaveValue("1");
  await expect(size.locator('option[value="4"]')).toHaveCount(0);
});
