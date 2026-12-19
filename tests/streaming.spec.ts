// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "./fixtures";

const midtown = "/map/ny/#view=geographic&lon=-73.977056&lat=40.752998&s=11800";
const settled = '#map[data-ready] > svg[data-sheet="ny-geographic-11800"][data-window]:not([data-pending])';
const cells = /\/ny-geographic-11800-\d+\.json$/;

for (const colorScheme of ["light", "dark"] as const) {
  test(`the ${colorScheme} geographic margin starts before the detailed drawing is assembled`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    // Keep the browser cache enabled. Request interception would disable it
    // and the CSS consumer could no longer reuse a completed preload.
    await page.goto(midtown);
    await expect(page.locator(settled)).toBeVisible();
    const name = `ny-geographic-11800-margin${colorScheme === "dark" ? "-dark" : ""}.webp`;
    await page.waitForFunction(
      (file) => performance.getEntriesByType("resource").some((r) => r.name.endsWith(file)),
      name
    );
    const { margins, baseEnd } = await page.evaluate(() => {
      const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
      return {
        margins: entries
          .filter((r) => r.name.includes("ny-geographic-11800-margin"))
          .map((r) => ({
            file: r.name.split("/").pop(),
            start: r.startTime
          })),
        baseEnd: entries.find((r) => r.name.endsWith("ny-geographic-11800-base.json"))!.responseEnd
      };
    });
    expect(margins.map((request) => request.file)).toEqual([name]);
    expect(margins[0].start).toBeLessThanOrEqual(baseEnd);
  });
}

async function pan(page: Page, dx: number, dy = 0) {
  await page.evaluate(
    ({ dx, dy }) => {
      const target = document.querySelector("#viewport")!;
      for (const [type, x, y] of [
        ["pointerdown", 700, 400],
        ["pointermove", 700 + dx, 400 + dy],
        ["pointerup", 700 + dx, 400 + dy]
      ] as const)
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y })
        );
    },
    { dx, dy }
  );
}

test("a quick re-grab skips the intermediate window and settles within the original margin", async ({ page }) => {
  await page.goto(midtown);
  const map = page.locator(settled);
  const original = await map.elementHandle();
  const box = await map.getAttribute("viewBox");
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  const requests: string[] = [];
  page.on("request", (request) => {
    if (cells.test(request.url())) requests.push(request.url());
  });

  // The whole first drag fits between animation frames. A second drag
  // returns inside the margin before the intermediate view is needed.
  await pan(page, 2100);
  await page.clock.runFor(128);
  expect(await original.getAttribute("viewBox")).toBe(box);
  expect(await original.getAttribute("data-pending")).toBeNull();
  await pan(page, -1950);
  await page.clock.runFor(300);
  expect(await original.evaluate((svg) => svg === document.querySelector("#map > svg"))).toBe(true);
  expect(await map.getAttribute("viewBox")).toBe(box);
  const offset = await page.locator("#map").evaluate((layer) => new DOMMatrix(layer.style.transform).e);
  expect(offset).toBeCloseTo(150, 1);
  expect(requests).toEqual([]);
});

for (const [dx, dy] of [
  [150, 0],
  [-150, 0],
  [0, 150],
  [0, -150]
]) {
  test(`small pans accumulate against the same loaded bounds (${dx}, ${dy})`, async ({ page }) => {
    await page.goto(midtown);
    const map = page.locator(settled);
    const initial = await map.getAttribute("data-window");
    const box = await map.getAttribute("viewBox");
    await pan(page, dx, dy);
    await expect
      .poll(() =>
        page.locator("#map").evaluate((layer) => {
          const { e, f } = new DOMMatrix(layer.style.transform);
          return [e, f];
        })
      )
      .toEqual([expect.closeTo(dx, 1), expect.closeTo(dy, 1)]);
    await expect(map).toHaveAttribute("viewBox", box!);
    await expect(map).toHaveAttribute("data-window", initial!);
    await pan(page, dx, dy);
    await expect(map).not.toHaveAttribute("data-window", initial!);
  });
}

test("an export commits a retained pan and keeps the vector margin", async ({ page }) => {
  await page.goto(midtown);
  const map = page.locator(settled);
  const box = await map.getAttribute("viewBox");
  await pan(page, 90);
  await expect.poll(() => page.locator("#map").evaluate((node) => node.style.transform)).toContain("translate3d");
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const svg = await readFile(await (await downloaded).path(), "utf8");
  const camera = await map.getAttribute("viewBox");
  expect(camera).not.toBe(box);
  expect(Number(camera!.split(" ")[0])).toBeCloseTo(Number(box!.split(" ")[0]) - 90, 1);
  expect(svg).toContain('viewBox="' + camera + '"');
  expect(svg).toContain('mask="url(#surround)"');
  expect(svg).toContain("<feGaussianBlur");
  expect(svg).not.toContain("-margin.webp");
});

test("a new projection can interrupt a window after XML parsing and before it replaces the map", async ({ page }) => {
  await page.goto(midtown);
  await expect(page.locator(settled)).toBeVisible();
  await page.evaluate(() => {
    const current = document.querySelector("#map > svg");
    const parse = DOMParser.prototype.parseFromString;
    DOMParser.prototype.parseFromString = function (source, type) {
      const doc = parse.call(this, source, type);
      if (doc.documentElement.getAttribute("data-sheet") === "ny-geographic-11800") {
        DOMParser.prototype.parseFromString = parse;
        setTimeout(() => {
          document.body.dataset.interrupted = String(current === document.querySelector("#map > svg"));
          document.querySelector<HTMLButtonElement>("#schematic")!.click();
        }, 0);
      }
      return doc;
    };
  });
  await pan(page, 2400);
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  await expect(page.locator("body")).toHaveAttribute("data-interrupted", "true");
  await expect(page.locator("#loading")).toBeHidden();
});

test("detailed cameras request sparse cells and a warm pan restores the same drawing", async ({ page }) => {
  const paths: string[] = [];
  page.on("request", (req) => paths.push(new URL(req.url()).pathname));
  await page.goto(midtown);
  const map = page.locator(settled);
  await expect(map).toBeAttached();
  const old = await map.elementHandle();
  const initial = await map.getAttribute("data-window");
  const loaded = paths.filter((path) => cells.test(path));
  expect(loaded.length).toBeGreaterThan(0);
  expect(loaded.length).toBeLessThan(10);
  expect(new Set(loaded).size).toBe(loaded.length);
  expect(paths.some((path) => path.endsWith("ny-geographic-11800.svg") || path.endsWith("-hours.json"))).toBe(false);
  const revision = loaded[0].split("/")[2];
  expect(revision).toMatch(/^[a-f0-9]{24}$/);
  expect(paths).toContain("/atlas/" + revision + "/zones/ny-index.json");
  await expect(map.locator('g[data-st="4"]')).toHaveCount(1);
  await expect(map.locator('g[data-st="133"]')).toHaveCount(0);
  await pan(page, 2400);
  await expect.poll(() => map.getAttribute("data-window")).not.toBe(initial);
  await expect(map.locator('g[data-st="363"]')).toHaveCount(1);
  const fetched = paths.filter((path) => cells.test(path));
  expect(fetched.length).toBeGreaterThan(loaded.length);
  expect(new Set(fetched).size).toBe(fetched.length);
  await pan(page, -2400);
  await expect(map).toHaveAttribute("data-window", initial!);
  expect(await old.evaluate((svg) => svg === document.querySelector("#map > svg"))).toBe(true);
  expect(paths.filter((path) => cells.test(path))).toEqual(fetched);
});

test("successive station taps supersede the old camera before it assembles another window", async ({ page }) => {
  await page.goto(midtown);
  const map = page.locator(settled);
  await expect(map).toBeVisible();
  const writes = await map.evaluate(async (svg) => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const updates: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) updates.push(record.attributeName!);
    });
    observer.observe(svg, { attributeFilter: ["viewBox", "data-pending"] });
    // Tap Grand Central and Penn Station on consecutive frames. The second
    // frame should still be moving the existing surface, with no native
    // layout or outstanding transfer for the intermediate camera.
    for (const station of [4, 132]) {
      const marker = svg.querySelector('g[data-st="' + station + '"]')!;
      for (const type of ["pointerdown", "pointerup"]) {
        marker.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: 710, clientY: 410 })
        );
      }
      await frame();
    }
    observer.disconnect();
    return updates;
  });
  expect(writes).toEqual([]);
  await expect(page.locator("#detail h2")).toHaveText("Penn Station");
  await expect(map.locator("#pin")).toBeAttached();
});

test("a phone builds the network list on demand and preserves its filters", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/map/ny/");
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  const toggle = page.locator("#layers");
  await expect(page.locator("#networks")).toHaveCount(0);
  await toggle.click();
  await page.getByRole("button", { name: "Hide Amtrak" }).click();
  await toggle.click();
  await expect(page.locator("#networks")).toHaveCount(0);
  await toggle.click();
  await expect(page.getByRole("button", { name: "Show Amtrak" })).toBeVisible();
});

const malformedGroups = {
  "invalid group": { other: { "123": "a" } },
  "empty group": { coast: {} },
  "array of records": { coast: ["a"] },
  "string of records": { coast: "a" },
  "invalid index": { coast: { invalid: "a" } },
  "invalid markup value": { coast: { "123": false } }
};
for (const failure of ["interrupted", "wrong cell", "truncated", ...Object.keys(malformedGroups)]) {
  test("A response that is " + failure + " keeps the previous surface and can be retried", async ({ page }) => {
    await page.goto(midtown);
    const map = page.locator(settled);
    await expect(map).toBeAttached();
    const original = await map.getAttribute("data-window");
    const originalBox = await map.getAttribute("viewBox");
    await page.route(
      cells,
      (route) => {
        if (failure === "interrupted") return route.abort("connectionreset");
        if (failure in malformedGroups) {
          const name = route.request().url().split("/").at(-1)!.slice(0, -5);
          const records = malformedGroups[failure as keyof typeof malformedGroups];
          return route.fulfill({ json: { name, records } });
        }
        if (failure === "wrong cell") return route.fulfill({ json: { name: "other", records: {} } });
        return route.fulfill({ body: '{"name":' });
      },
      { times: 1 }
    );
    await pan(page, 2500);
    await expect(page.locator("#loading code")).toHaveText(cells);
    await expect(page.locator("#map > svg")).toHaveAttribute("data-window", original!);
    await expect(page.locator("#map > svg")).toHaveAttribute("viewBox", originalBox!);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(map).toBeAttached();
    await expect(map).not.toHaveAttribute("data-window", original!);
    await expect(page.locator("#loading")).toBeHidden();
  });
}

test("a delayed window cannot overwrite a newer projection", async ({ page }) => {
  await page.goto(midtown);
  await expect(page.locator(settled)).toBeAttached();
  let resolve!: () => void;
  const promise = new Promise<void>((start) => {
    resolve = start;
  });
  await page.route(cells, async (route) => {
    await promise;
    await route.continue();
  });
  const pending = page.waitForRequest(cells);
  await pan(page, 3000);
  const request = await pending;
  const aborted = page.waitForEvent("requestfailed", (r) => r === request);
  await page.locator("#schematic").click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
  resolve();
  await aborted;
  await expect(page.locator("#loading")).toBeHidden();
});

test("selecting an hour on demand retries a missing timetable without losing the station", async ({ page }) => {
  await page.route("**/ny-hours.json", (route) => route.fulfill({ json: {} }), { times: 1 });
  await page.goto("/map/ny/#station=4");
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  await page.locator(".serviceTime").click();
  await page.getByRole("button", { name: "Show scheduled service" }).click();
  await expect(page.locator("#loading code")).toContainText("ny-hours.json");
  await expect(page).not.toHaveURL(/hour=/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(/hour=8/);
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
});

for (const format of ["SVG", "PNG", "JPEG", "JXL"]) {
  test("current-view " + format + " export waits for a new tile at the same scale", async ({ page }) => {
    await page.goto(midtown);
    await expect(page.locator(settled)).toBeAttached();
    let resolve!: () => void;
    const promise = new Promise<void>((start) => {
      resolve = start;
    });
    await page.route(cells, async (route) => {
      await promise;
      await route.continue();
    });
    const pending = page.waitForRequest(cells);
    await pan(page, 2200);
    await pending;
    await page.locator("#export").click();
    await page.getByText("Current view", { exact: true }).click();
    await page.getByRole("radio", { name: format }).click();
    if (format !== "SVG") await page.locator("select").selectOption("1");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download " + format }).click();
    await expect(page.locator("#map > svg")).toHaveAttribute("data-pending", "");
    await expect(page.locator("#exporter button[type=submit]")).toBeDisabled();
    resolve();
    const file = await downloaded;
    const bytes = await readFile(await file.path());
    if (format !== "SVG") {
      const signature = { PNG: "89504e470d0a1a0a", JPEG: "ffd8", JXL: "ff0a" }[format as "PNG" | "JPEG" | "JXL"];
      expect(bytes.subarray(0, signature.length / 2).toString("hex")).toBe(signature);
      expect(bytes.length).toBeGreaterThan(10000);
      return;
    }
    const svg = bytes.toString("utf8");
    expect(svg).toContain("Newark Penn");
    expect(svg).not.toContain('id="targets"');
    expect(svg).toContain('viewBox="' + (await page.locator(settled).getAttribute("viewBox")) + '"');
  });
}

async function choose(page: Page, name: string) {
  await page.locator("#zone").click();
  await page.getByRole("menuitem", { name }).click();
}

test("a shared marker at a cell edge has one hit target and obeys both filters", async ({ page }) => {
  // Mineola's center lies less than a native pixel from the vertical seam.
  await page.goto("/map/ny/#view=geographic&lon=-73.640863&lat=40.740347&s=11800");
  const map = page.locator(settled);
  const marker = map.locator('g[data-st="134"]');
  await expect(marker).toHaveCount(1);
  await page.getByRole("switch", { name: "Station labels" }).click();
  await page.getByRole("button", { name: "Hide Long Island Rail Road" }).click();
  await expect(marker).toBeHidden();
  const initial = await map.getAttribute("data-window");
  await pan(page, 300);
  await expect(map).not.toHaveAttribute("data-window", initial!);
  await expect(marker).toHaveCount(1);
  await expect(marker).toHaveAttribute("display", "none");
  await page.getByRole("button", { name: "Show Long Island Rail Road" }).click();
  await expect(marker).toBeVisible();
  await expect(map.locator("text[data-st]:visible")).toHaveCount(0);
  await marker.click();
  await expect(page.locator("#detail h2")).toHaveText("Mineola");
});

for (const oversized of [false, true]) {
  test(`invalid SVG can be retried ${oversized ? "after cache pressure evicts the base" : "while the base is cached"}`, async ({
    page
  }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "deviceMemory", { value: 2 }));
    // An oversized fragment leaves the cache before the assembled XML is parsed.
    const broken = "<svg" + (oversized ? " ".repeat(1_510_000) : "");
    const base = "**/ny-geographic-11800-base.json";
    await page.route(
      base,
      (route) => route.fulfill({ json: { name: "ny-geographic-11800-base", records: { "0": broken } } }),
      { times: 1 }
    );
    await page.goto(midtown);
    await expect(page.locator("#loading code")).toContainText("11800-base.json");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(settled)).toBeAttached();
  });
}

test("a tiled window still passes the sanitizer before insertion", async ({ page }) => {
  await page.route("**/ny-geographic-11800-base.json", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.records["0"] = data.records["0"].replace(
      /<svg[^>]*>/,
      '$&<script>alert("bad")</script><path id="untrusted" stroke="url(https://example.invalid/)" onload="alert(1)"/>'
    );
    await route.fulfill({ json: data });
  });
  await page.goto(midtown);
  const map = page.locator(settled);
  await expect(map).toBeAttached();
  await expect(map.locator('script,#untrusted,[onload],[stroke*="invalid"]')).toHaveCount(0);
});

test("a cached city can acquire its timetable when returning with an hour set", async ({ page }) => {
  await page.goto("/map/ny/");
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await choose(page, "DMV & Baltimore");
  await expect(page.locator("#zone")).toContainText("DMV & Baltimore");
  await page.locator(".serviceTime").click();
  await page.getByRole("button", { name: "Show scheduled service" }).click();
  await expect(page).toHaveURL(/hour=8/);
  await choose(page, "Tri-State Area");
  await expect(page).toHaveURL(/ny\/.*hour=8/);
  await expect(page.locator(".serviceTime")).toContainText("8 AM");
});

for (const success of [true, false]) {
  test("a reset supersedes a late " + (success ? "timetable" : "timetable error"), async ({ page }) => {
    let resume!: () => void;
    const wait = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const pattern = "**/ny-hours.json";
    let requests = 0;
    await page.route(pattern, async (route) => {
      requests++;
      await wait;
      if (success) await route.continue();
      else await route.fulfill({ status: 404 });
    });
    await page.goto("/map/ny/");
    const pending = page.waitForRequest(pattern);
    for (let i = 0; i < 2; i++) {
      await page.locator(".serviceTime").click();
      await page.getByRole("button", { name: "Show scheduled service" }).click();
      await pending;
    }
    await choose(page, "Reset map and filters");
    const done = page.waitForResponse(pattern);
    resume();
    await (await done).finished();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await expect(page).not.toHaveURL(/hour=/);
    await expect(page.locator("#loading")).toBeHidden();
    expect(requests).toBe(1);
  });
}

test("a cold geographic destination can open directly on a tiled level", async ({ page }) => {
  await page.goto("/map/ny/#view=geographic");
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  await choose(page, "Metro Atlanta");
  await expect(page.locator("#map > svg[data-window]")).toHaveAttribute("data-sheet", "atl-geographic-2700");
});

test("a resize takes ownership of overlapping reads and evicts old cells under pressure", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "deviceMemory", { value: 2 }));
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const counts: string[] = [];
  await page.route(cells, async (route) => {
    counts.push(route.request().url());
    await wait;
    await route.continue();
  });
  await page.goto(midtown);
  await expect.poll(() => counts.length).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  );
  resume();
  await expect(page.locator(settled)).toHaveAttribute("width", "1920");
  expect(new Set(counts).size).toBe(counts.length);
  const initial = await page.locator(settled).getAttribute("data-window");
  for (const step of [1800, 1800, 1800, 1800, -7200]) {
    const old = await page.locator(settled).getAttribute("data-window");
    await pan(page, step);
    await expect.poll(() => page.locator(settled).getAttribute("data-window")).not.toBe(old);
  }
  await expect(page.locator(settled)).toHaveAttribute("data-window", initial!);
});
