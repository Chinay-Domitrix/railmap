// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Compare two production builds on the same machine. Simulate a small device
 * with a capped V8 heap, GPU budget, throttled CPU and memory pressure. The
 * frame samples are diagnostic only. They are not real-user INP measurements.
 */
import { chromium } from "@playwright/test";
import { preview } from "vite";

const root = process.argv[2] ?? ".";
const server = await preview({ root, configFile: false, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  args: ["--js-flags=--max-old-space-size=96", "--force-gpu-mem-available-mb=64"]
});

/** Inject inside the document so the Playwright connection adds no time
 * between events. Select the same stations by stable index on both builds.
 * Wait for the new card and another animation frame before the next input. */
async function sample(action) {
  const next = () => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())));
  const viewport = document.querySelector("#viewport");
  function pointer(type, x, target = viewport) {
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, clientX: x, clientY: 490, pointerId: 1, button: 0, pointerType: "mouse" })
    );
  }
  // These ten Midtown markers share a viewport in both projections. A
  // distant station is searchable but need not have an offscreen hit target.
  const stations = [132, 4, 484, 481, 479, 492, 496, 712, 711, 612];
  // A native camera change during a continuous gesture forces SVG layout.
  // Count only writes inside the sample, excluding the final sharp redraw.
  let viewBoxWrites = 0;
  let replacements = 0;
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === "childList") replacements++;
      else viewBoxWrites++;
    }
  });
  observer.observe(document.querySelector("#map"), { childList: true });
  observer.observe(document.querySelector("#map > svg"), { attributeFilter: ["viewBox"] });
  if (action === "pan") pointer("pointerdown", 710);
  const times = [];
  let then = await next();
  for (let i = 0; i < (action === "station" ? stations.length : 48); i++) {
    if (action === "pan") pointer("pointermove", 710 + Math.sin(i / 8) * 190);
    if (action === "regrab") {
      // Cross the original margin, lift for six frames, then drag back.
      // Include the gap so a redraw blocking the next press is measurable.
      if (i === 0) pointer("pointerdown", 600);
      if (i <= 20) pointer("pointermove", 600 + i * 22);
      if (i === 21) pointer("pointerup", 1040);
      if (i === 27) pointer("pointerdown", 1040);
      if (i > 27) pointer("pointermove", 1040 - (i - 27) * 22);
    }
    if (action === "zoom")
      viewport.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: Math.cos(i / 6) * 10,
          clientX: 760,
          clientY: 485,
          bubbles: true,
          cancelable: true
        })
      );
    if (action === "station") {
      const title = () => document.querySelector("#detail h2")?.textContent;
      const previous = title();
      const target = document.querySelector(`#map g[data-st="${stations[i]}"]`);
      if (!target) throw Error("Missing station " + stations[i]);
      pointer("pointerdown", 710, target);
      pointer("pointerup", 710, target);
      do {
        await next();
        if (performance.now() - then > 5000) throw Error("Station card did not update");
      } while (!title() || title() === previous);
    }
    const now = await next();
    times.push(now - then);
    then = now;
  }
  if (action === "pan") pointer("pointerup", 710);
  if (action === "regrab") pointer("pointerup", 600);
  observer.disconnect();
  return { times: times.sort((a, b) => a - b), viewBoxWrites, replacements };
}

async function measure(mode) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 3 });
  await page.addInitScript(() => Object.defineProperty(navigator, "deviceMemory", { value: 2 }));
  const url = server.resolvedUrls.local[0];
  const catalog = await (await fetch(url + "zones/ny-index.json")).json();
  const [x, y] = catalog[mode].rail.stations.find((s) => s.name === "Penn Station").xy;
  const geographic = mode === "geographic";
  const latitude = geographic ? (Math.atan(Math.sinh((y * Math.PI) / -180)) * 180) / Math.PI : y;
  await page.goto(
    url +
      "map/ny/#" +
      new URLSearchParams({ z: "ny", view: mode, s: geographic ? "4400" : "3600", lon: x, lat: latitude })
  );
  await page.waitForSelector('#map[data-ready] svg[data-sheet$="-4400"]');
  await page.waitForTimeout(1300);
  await page.mouse.move(700, 490);
  console.log(mode, await page.locator("#viewport *").count(), "mounted elements");
  await cdp.send("Memory.simulatePressureNotification", { level: "moderate" });
  for (const action of ["pan", "regrab", "zoom", "station"]) {
    const { times, viewBoxWrites, replacements } = await page.evaluate(sample, action);
    const quantile = (p) => Math.round(times[Math.ceil(times.length * p) - 1]);
    console.log(action, {
      medianMs: quantile(0.5),
      p95Ms: quantile(0.95),
      maxMs: quantile(1),
      viewBoxWrites,
      replacements
    });
    await page.waitForTimeout(750);
  }
  await page.close();
  if (errors.length) throw errors[0];
}
try {
  await measure("geographic");
  await measure("schematic");
} finally {
  await browser.close();
  await server.close();
}
