// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Validate incomplete catalogs, bad deep links, and interrupted downloads. */
import { readFile } from "node:fs/promises";
import type { Request } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";

async function visit(page: Page, hash = "") {
  await page.goto("/map/ny/" + hash);
  await expect(page.locator("#map[data-ready]")).toBeVisible();
}

test("a station link preserves the camera and Back returns from a branch to its hub", async ({ page }) => {
  await visit(page, "#station=4&s=1650&lon=0.79&lat=0.57");
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  const original = page.url();
  await page.locator("#detail").getByText("Babylon Branch", { exact: true }).click();
  await expect(page.locator("#detail section").nth(1)).toContainText("Branch");
  // Both clicks can reach the old button before the next animation frame.
  await page.locator("#detail .back").evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  await expect(page).toHaveURL(original);
  await expect(page.locator("#detail .back")).toHaveCount(0);
  await expect(page.locator("#map #pin")).toBeAttached();
});

test("a single-line network, a route note and an alternate projection retain their details", async ({ page }) => {
  await visit(page);
  await page.locator('[data-network="sir"]').click();
  await expect(page.locator("#detail .title small")).toHaveText("1 line");
  await page.locator("#detail .close").click();
  await page.locator('[data-network="mnr"]').click();
  await page.locator("#detail .list button").filter({ hasText: "Waterbury" }).click();
  await expect(page.locator("#detail")).toContainText("approximate");
  await page.locator("#geographic").click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(page.locator("#detail")).toContainText("Replacement buses");
  await page.locator("#detail .back").click();
  await expect(page.locator("#detail h2")).toHaveText("Metro-North Railroad");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(page.locator("#map #selection")).toHaveCount(0);
});

test("unknown station and invalid geographic coordinates leave the map usable", async ({ page }) => {
  await visit(page, "#station=-1&lat=500&s=555&lon=NaN&view=geographic");
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await page.locator("#export").click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: /Download SVG/i }).click();
  expect((await pending).suggestedFilename()).toBe("railmap-ny-geographic.svg");
});

test("an unrecognized line and substring search do not leave a stale selection", async ({ page }) => {
  await visit(page, "#line=missing&view=geographic&lat=40.77&lon=-74.045&s=1030");
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  const search = page.getByRole("combobox");
  await search.fill("nction");
  await expect(page.getByRole("option").filter({ hasText: "Secaucus Junction" })).toBeVisible();
  await search.fill("definitely not a station");
  await expect(page.getByText("No stations or lines found.")).toBeVisible();
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name: "Reset map and filters" }).click();
  await expect(page.locator("#clear")).toBeHidden();
});

test("wheel deltas in lines and pages zoom without opening a panel", async ({ page }) => {
  await visit(page);
  const map = page.locator("#map");
  const zoom = () => Number(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("s"));
  const before = zoom();
  await map.dispatchEvent("wheel", { deltaMode: 1, deltaY: -3, ctrlKey: true, clientX: 700, clientY: 380 });
  await expect.poll(zoom).toBeGreaterThan(before);
  await map.dispatchEvent("wheel", { deltaMode: 2, deltaY: 1, clientX: 700, clientY: 380 });
  await expect.poll(zoom).toBeLessThan(before);
  await map.click({ button: "right", position: { x: 680, y: 370 } });
  await expect(page.locator("#detail")).toBeHidden();
});

for (const parser of ["native", "fallback"] as const) {
  test(`${parser} sanitizer protects downloaded sheets, line overlays and exports`, async ({ page }) => {
    if (parser === "fallback") {
      await page.addInitScript(() => {
        Reflect.deleteProperty(window, "Sanitizer");
        Reflect.deleteProperty(Element.prototype, "setHTML");
      });
    }
    const compatibilityScripts: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/assets/purify.")) compatibilityScripts.push(request.url());
    });
    // Preserve the real sheet name, symbols and hit targets. Checking those
    // identifiers alone would accept both of these altered responses.
    const external: string[] = [];
    await page.route("https://example.invalid/**", (route) => {
      external.push(route.request().url());
      return route.abort();
    });
    await page.route("**/zones/ny-geographic-*.svg", async (route) => {
      const response = await route.fetch();
      const sprite = route.request().url().includes("-line-");
      const marker = sprite ? "overlay-probe" : "sheet-probe";
      const extra = `<g data-caption="${marker}" id="unexpected-id" data-unknown="discard" onmouseover="document.body.dataset.probe='fired'">
      <svg><path data-caption="nested-drawing" d="M0 0"/></svg>
      <script>document.body.dataset.probe='fired'</script>
      <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">unexpected HTML</div></foreignObject>
      <use href="https://example.invalid/test.svg#part"/>
      <use href="#zoneBoundary"/>
      <rect filter="url(#unexpected)" mask="url(#unexpected)" clip-path="url(#unexpected)" stroke="url(#unexpected)"/>
      <path style="display:none" fill="url(https://example.invalid/test.svg#paint)" d="M0 0"/>
    </g>`;
      const end = sprite ? "</symbol>" : "</svg>";
      const body = (await response.text())
        .replace("<svg ", '<svg onload="document.body.dataset.probe=1" ')
        .replaceAll(end, extra + end);
      await route.fulfill({ response, body });
    });
    await visit(page, "#view=geographic&line=subway-G&s=555&lon=-73.94&lat=40.72");
    const map = page.locator("#map");
    await expect(map.locator('#selection [data-caption="overlay-probe"]')).toBeAttached();
    expect(compatibilityScripts).toHaveLength(parser === "native" ? 0 : 1);
    await expect(map.locator("use, [href], [data-unknown], #unexpected-id")).toHaveCount(0);
    await expect(map.locator('g[mask="url(#surround)"] path')).toBeAttached();
    const interior = map.locator('g[clip-path="url(#coverage)"]');
    await expect(interior.locator("path[fill-rule]")).toBeAttached();
    await expect(interior.locator("path[data-borders]")).toHaveAttribute("pointer-events", "none");
    await expect(map.locator("#zoneBoundary")).toBeAttached();
    await expect(map.locator("filter feGaussianBlur").first()).toBeAttached();
    for (const marker of ["sheet-probe", "overlay-probe"]) {
      const probe = map.locator(`[data-caption="${marker}"]`);
      await probe.dispatchEvent("mouseover");
      await expect(
        probe.locator("script, svg, foreignObject, [href], [style], [fill], [stroke], [filter], [mask], [clip-path]")
      ).toHaveCount(0);
      await expect(probe).not.toHaveAttribute("onmouseover");
    }
    expect(await page.locator("body").getAttribute("data-probe")).toBeNull();
    expect(external).toEqual([]);

    await page.locator("#export").click();
    await page.getByText("Current view", { exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download SVG" }).click();
    const svg = await readFile(await (await pending).path(), "utf8");
    expect(svg).toContain("overlay-probe");
    expect(svg).toContain("sheet-probe");
    expect(svg).not.toMatch(
      /<script|<use\b|nested-drawing|foreignObject|onload=|onmouseover|example\.invalid|unexpected HTML|#unexpected/i
    );
  });
}

test("the viewer validates the full XML when Web Crypto is unavailable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window.crypto, "subtle", { value: undefined }));
  await visit(page, "#view=geographic");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
});

test("a missing compatibility parser leaves the original drawing in place", async ({ page }) => {
  // A browser can expose the configuration API without the safe insertion method.
  await page.addInitScript(() => Reflect.deleteProperty(Element.prototype, "setHTML"));
  await page.route("**/assets/purify.*.js", (route) => route.abort());
  await visit(page);
  await page.locator("#geographic").click();
  await expect(page.locator("#loading")).toContainText("Move the map to retry");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
});

test("the original sheet survives mislabeled replacements and truncated service sprites", async ({ page }) => {
  await page.route("**/ny-geographic-*.svg", (route) =>
    route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg" data-sheet="unexpected"><g/></svg>' })
  );
  await visit(page);
  await page.locator("#geographic").click();
  await expect(page.locator("#loading")).toContainText("Move the map to retry");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await page.locator("#schematic").click();
  await expect(page.locator("#loading")).toBeHidden();
  const error = page.waitForEvent("console", (msg) => msg.text().includes("Missing service layer"));
  await page.route("**/*-line-*.svg", (route) =>
    route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="level-245"/></svg>' })
  );
  await page.locator('[data-network="sir"]').click();
  await page.locator("#detail .list button").first().click();
  await expect(page.locator("#loading")).toContainText("Move the map to retry");
  await error;
  await expect(page.locator("#selection")).toHaveCount(0);
});

test("missing schematic data falls back to geographic mode on a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/ny-index.json", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    delete data.schematic;
    await route.fulfill({ response, json: data });
  });
  await visit(page);
  await expect(page.locator("#modes")).toHaveCount(0);
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
});

test("map gestures before the catalog arrives are ignored", async ({ page }) => {
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route("**/ny-index.json", async (route) => {
    await paused;
    await route.continue();
  });
  const requested = page.waitForRequest("**/ny-index.json");
  await page.goto("/map/ny/", { waitUntil: "domcontentloaded" });
  await requested;
  const map = page.locator("#map");
  await map.dispatchEvent("pointerdown", { button: 0 });
  await map.dispatchEvent("pointermove", { pointerType: "mouse" });
  await map.dispatchEvent("wheel", { deltaY: -200 });
  await expect(map).not.toHaveClass(/dragging/);
  resume();
  await expect(page.locator("#map[data-ready]")).toBeVisible();
});

for (const [format, asset] of [
  ["PNG", ""],
  ["JXL", "**/*.wasm"],
  ["JXL", "**/jxl.worker-*.js"]
]) {
  test(format + " export can recover from a failed " + (asset || "canvas"), async ({ page }) => {
    await visit(page);
    if (asset) await page.route(asset, (route) => route.fulfill({ status: 503 }));
    else
      await page.evaluate(() => {
        HTMLCanvasElement.prototype.toBlob = (callback) => callback(null);
      });
    await page.locator("#export").click();
    await page.getByText("Current view", { exact: true }).click();
    await page.getByRole("radio", { name: format, exact: true }).click();
    await page.getByRole("button", { name: "Download " + format }).click();
    await expect(page.locator("#error")).toContainText("Could not export");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.locator("#exporter")).toBeHidden();
  });
}

test("a click on a station follows its marker and a double-click there does not zoom", async ({ page }) => {
  await visit(page, "#s=1650&lon=0.79&lat=0.57");
  const map = page.locator("#map");
  await expect(map.locator("svg").first()).toHaveAttribute("data-sheet", "ny-schematic-1650");
  const stop = map.locator('g[data-st="4"] > circle[fill="transparent"]').first();
  const top = (await map.boundingBox())!.y;
  await stop.dispatchEvent("pointermove", { pointerType: "mouse", clientX: 650, clientY: top + 15 });
  const tip = page.locator("#tooltip");
  await expect(tip).toHaveText("Grand Central");
  expect((await tip.boundingBox())!.y).toBeGreaterThan(top + 15);
  const artwork = map.locator(":scope > svg");
  const viewport = await artwork.getAttribute("viewBox");
  await stop.dispatchEvent("dblclick", { clientX: 650, clientY: top + 15 });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await artwork.getAttribute("viewBox")).toBe(viewport);
  await stop.click();
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  await expect(page).toHaveURL(/station=4/);
});

test("an active projection and an empty desktop map click preserve the layer panel", async ({ page }) => {
  await visit(page);
  await page.locator("#schematic").click();
  await page.mouse.click(750, 150);
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.locator("#layerBody")).toBeVisible();
  await expect(page.locator("#schematic")).toHaveAttribute("aria-pressed", "true");
});

test("Back from a bookmarked line opens its network", async ({ page }) => {
  await visit(page, "#line=subway-G");
  await page.locator("#detail .back").click();
  await expect(page.locator("#detail h2")).toHaveText("NYC Subway");
});

test("a service selected from search opens its ordered stops", async ({ page }) => {
  await visit(page);
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("Babylon Branch");
  await page.getByRole("option", { name: /Babylon Branch/ }).click();
  await expect(page.locator("#detail h2")).toHaveText("Babylon Branch");
  await expect(page.locator("#detail .stopSequence").first()).toBeVisible();
});

test("a second form submission while encoding cannot start a second download", async ({ page }) => {
  await page.clock.install();
  await visit(page);
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  await page.route("**/*.woff2", async (route) => {
    requests++;
    await waiting;
    await route.continue();
  });
  // The only new font request should come from embedding it in the SVG.
  // A lazy stylesheet can cause a second one even with a single submission.
  const stylesheets: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "stylesheet") stylesheets.push(request.url());
  });
  const first = page.waitForRequest("**/*.woff2");
  await page.getByRole("button", { name: "Download SVG" }).click();
  await first;
  const form = page.locator("#exporter form");
  await expect(form.locator("button[type=submit]")).toBeDisabled();
  await form.evaluate((element: HTMLFormElement) => element.requestSubmit());
  const pending = page.waitForEvent("download");
  release();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("railmap-ny.svg");
  expect(stylesheets).toEqual([]);
  expect(requests).toBe(1);
  const available = () =>
    page.evaluate(async (url) => {
      try {
        return (await fetch(url)).ok;
      } catch {
        return false;
      }
    }, download.url());
  expect(await available()).toBe(true);
  await page.clock.fastForward(61000);
  expect(await available()).toBe(false);
});

for (const [kind, body] of [
  ["empty", ""],
  ["truncated", '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/>'],
  ["fully stripped", '<svg xmlns="http://www.w3.org/2000/svg"><script>void 0</script></svg>']
]) {
  test(`${kind} responses cannot replace a working map`, async ({ page }) => {
    await page.route("**/ny-geographic-*.svg", (route) => route.fulfill({ body }));
    await visit(page);
    await page.locator("#geographic").click();
    await expect(page.locator("#loading")).toContainText("Move the map to retry");
    await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  });
}

test("a queued zoom reversal survives a frame slower than the gesture timeout", async ({ page }) => {
  // The browser discovers the CSS background after the sheet is mounted.
  // Finish the initial load before counting requests caused by the gesture.
  const margin = page.waitForResponse(/ny-schematic-1030-margin(-dark)?\.webp$/);
  await visit(page, "#s=1030&lon=0.8&lat=0.5");
  const initial = await margin;
  expect(initial.ok()).toBe(true);
  const map = page.locator("#map > svg");
  await expect(map).toHaveAttribute("data-sheet", "ny-schematic-1030");
  await expect(map.locator('rect[filter="url(#paperBlur)"]')).toBeAttached();
  await expect(map.locator("filter#paperBlur feGaussianBlur")).toBeAttached();
  const requested: Request[] = [];
  page.on("request", (request) => {
    if (request.url().includes("ny-schematic-")) requested.push(request);
  });
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  const original = await map.getAttribute("viewBox");
  const wheel = (deltaY: number) => map.dispatchEvent("wheel", { deltaY, clientX: 700, clientY: 400 });
  await wheel(-180);
  await page.clock.runFor(16);
  // Simulate an expensive first paint and a wheel event still queued behind
  // it. The ordinary 130 ms delay would expire even starting after that paint.
  await page.clock.fastForward(132);
  await page.clock.runFor(160);
  expect(await map.getAttribute("viewBox")).toBe(original);
  expect(await page.locator("#map").evaluate((layer) => layer.style.transform)).not.toBe("");
  await wheel(180);
  await page.clock.runFor(250);
  expect(await page.locator("#map").evaluate((layer) => layer.style.transform)).toBe("");
  await expect(map).toHaveAttribute("data-sheet", "ny-schematic-1030");
  // Vite may revalidate the current CSS image. No new level or image
  // bytes should be downloaded when the camera returns to its start.
  for (const request of requested) {
    expect(request.url()).toBe(initial.url());
    await (await request.response())!.finished();
    expect((await request.sizes()).responseBodySize).toBe(0);
  }
});

test("a completed response cannot paint a sheet after the user switches back", async ({ page }) => {
  // Model a response already read from the network. Aborting a fetch can no
  // longer reject its body promise once the browser has finished reading it.
  await page.addInitScript(() => {
    const readBytes = Response.prototype.arrayBuffer;
    Response.prototype.arrayBuffer = async function () {
      const body = await readBytes.call(this);
      if (this.url.includes("ny-geographic-")) {
        document.dispatchEvent(new Event("sheet-read"));
        await new Promise<void>((resolve) =>
          document.addEventListener("continue-sheet", () => resolve(), { once: true })
        );
      }
      return body;
    };
    document.addEventListener("sheet-read", () => (document.body.dataset.read = "true"), { once: true });
  });
  await visit(page);
  await expect(page.locator("body")).toHaveAttribute("data-read", "true");
  await page.locator("#geographic").click();
  await expect(page.locator("#geographic")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#schematic").click();
  await expect(page.locator("#loading")).toBeHidden();
  await page.evaluate(async () => {
    document.dispatchEvent(new Event("continue-sheet"));
    await new Promise(requestAnimationFrame);
  });
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
});

test("a blocked projection cannot be exported under the new mode", async ({ page }) => {
  const drawing = "**/ny-geographic-*.svg";
  await page.route(drawing, (route) => route.fulfill({ status: 403 }));
  await visit(page);
  await page.locator("#geographic").click();
  await expect(page.locator("#loading")).toContainText("HTTP 403");
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  const files: string[] = [];
  page.on("download", (download) => files.push(download.suggestedFilename()));
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  const save = page.getByRole("button", { name: "Download SVG" });
  await save.click();
  await expect(page.locator("#error")).toContainText("HTTP 403");
  await expect(page.locator("#error")).toContainText("/zones/ny-geographic-");
  expect(files).toEqual([]);
  await page.unroute(drawing);
  const waiting = page.waitForEvent("download");
  await save.click();
  const downloaded = await waiting;
  const svg = await readFile(await downloaded.path(), "utf8");
  const current = page.locator("#map > svg");
  await expect(current).toHaveAttribute("data-sheet", /^ny-geographic-/);
  expect(svg).toContain('viewBox="' + (await current.getAttribute("viewBox")) + '"');
  await expect(page.locator("#loading")).toBeHidden();
});

test("retrying a malformed drawing keeps the camera and replaces the previous sheet", async ({ page }) => {
  const drawing = "**/ny-geographic-*.svg";
  await page.route(drawing, (route) => route.fulfill({ contentType: "image/svg+xml", body: "<svg" }));
  await visit(page);
  await page.locator("#geographic").click();
  const notice = page.getByRole("status");
  await expect(notice).toContainText("Invalid or incomplete file");
  await expect(notice.locator("code")).toHaveText(/\/zones\/ny-geographic-\d+\.svg$/);
  const camera = page.url();
  await page.unroute(drawing);
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await expect(notice).toBeHidden();
  expect(page.url()).toBe(camera);
});

for (const [format, status, contentType, reason] of [
  ["svg", 403, "text/html", "Access denied (HTTP 403)"],
  ["png", 200, "text/html", "Unexpected web page"],
  ["jpeg", 200, "image/jpeg", "Invalid or incomplete file"],
  ["jxl", 200, "application/xhtml+xml", "Unexpected web page"]
] as const) {
  test("a blocked " + format + " poster stays in the export dialog and retries the same file", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const name = "railmap-ny-schematic." + format;
    const files: string[] = [];
    page.on("download", (download) => files.push(download.suggestedFilename()));
    await page.route(
      "**/downloads/" + name,
      (route) =>
        route.fulfill({
          status,
          contentType,
          body: "<h1>Private block page</h1>"
        }),
      { times: 1 }
    );
    await visit(page);
    await page.locator("#export").click();
    await page.getByRole("radio", { name: format.toUpperCase(), exact: true }).click();
    const save = page.getByRole("button", { name: "Download " + format.toUpperCase() });
    await save.click();
    await expect(page.locator("#error")).toContainText(reason);
    await expect(page.locator("#error code")).toHaveText(new URL("/downloads/" + name, page.url()).href);
    await expect(page.locator("#error")).not.toContainText("Private block page");
    await expect(save).toBeInViewport({ ratio: 1 });
    expect(files).toEqual([]);
    const waiting = page.waitForEvent("download");
    await save.click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe(name);
    expect((await readFile(await file.path())).equals(await readFile("dist/downloads/" + name))).toBe(true);
    await expect(page.locator("#exporter")).toBeHidden();
  });
}
