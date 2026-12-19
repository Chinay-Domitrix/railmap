// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Run this same driver on a saved release directory and its replacement.
 * Each repetition starts in a fresh context. Report every sample as JSONL
 * so network, paint, heap and interaction costs can be compared separately.
 */
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { cpus, release } from "node:os";
import { credentials } from "./benchmark-host.mjs";

const [root = ".", count = "5", profile = "all", heapMode] = process.argv.slice(2);
if (heapMode && heapMode !== "--retained") throw Error("Expected --retained");
const live = root === "live" || root === "stage";
const httpCredentials = live ? credentials(root) : undefined;
const server = live
  ? null
  : await preview({
      root,
      configFile: false,
      preview: { host: "127.0.0.1", port: 0 },
      plugins: [
        {
          name: "cache-fingerprinted-resources",
          configurePreviewServer(server) {
            server.middlewares.use((req, res, next) => {
              if (/^\/(assets|atlas)\//.test(req.url))
                res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
              next();
            });
          }
        }
      ]
    });
const baseURL = httpCredentials?.origin ?? server.resolvedUrls.local[0];
const profiles = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
  cpu: { width: 390, height: 844 },
  constrained: { width: 390, height: 844 }
};
const network = { offline: false, latency: 80, downloadThroughput: 1250000, uploadThroughput: 250000 };
const args = ["--js-flags=--max-old-space-size=96", "--force-gpu-mem-available-mb=64"];
const log = (row) => console.log(JSON.stringify(row));

/** Time from activation through a rendering opportunity after the correct
 * interactive sheet settles. Exclude previews and pending gesture transforms.
 * A second observation checks that the frame still shows that selection. */
function instrument() {
  performance.setResourceTimingBufferSize(2500);
  // A desktop normally starts predicting the other projection after 40 ms.
  // Hold only that read at the fetch boundary until activation. No geographic
  // bytes can reach the first switch early, even on a slow test machine.
  const firstProjection = Promise.withResolvers();
  const originalFetch = window.fetch;
  if (!location.hash) {
    window.fetch = async (url, options) => {
      if (String(url).includes("/ny-geographic-")) await firstProjection.promise;
      return originalFetch(url, options);
    };
  }
  const previews = [];
  const observer = new PerformanceObserver((list) => previews.push(...list.getEntries()));
  observer.observe({ type: "element", buffered: true });
  window.measureAction = async (name, selector, action, argument) => {
    const viewport = document.getElementById("viewport");
    const map = () => document.querySelector("#map[data-ready] > svg");
    const next = () => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())));
    const before = map()?.getAttribute("viewBox");
    const frames = [];
    const start = action ? performance.now() : 0;
    const fire = (type, x, target = viewport) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerType: "mouse",
          pointerId: 1,
          button: 0,
          clientX: x,
          clientY: 412
        })
      );
    if (name === "cold projection" || name === "warm overview") {
      window.fetch = originalFetch;
      firstProjection.resolve();
    }
    if (action === "press") document.querySelector(argument).click();
    if (action === "station") {
      const target = map().querySelector('g[data-st="4"]');
      fire("pointerdown", 210, target);
      fire("pointerup", 210, target);
    }
    if (action === "pan" || action === "zoom") {
      if (action === "pan") fire("pointerdown", 200);
      let previous = start;
      for (let i = 1; i <= 18; i++) {
        if (action === "pan") fire("pointermove", 200 + (argument * i) / 18);
        else
          viewport.dispatchEvent(
            new WheelEvent("wheel", {
              bubbles: true,
              cancelable: true,
              clientX: innerWidth / 2,
              clientY: 412,
              deltaY: argument / 18
            })
          );
        const now = await next();
        frames.push(now - previous);
        previous = now;
      }
      if (action === "pan") fire("pointerup", 200 + argument);
    }
    const released = performance.now();
    const correct = () => {
      const svg = map();
      return (
        svg &&
        !document.documentElement.matches(".restoring,.preview-pending") &&
        !svg.parentElement.style.transform &&
        !svg.hasAttribute("data-pending") &&
        document.querySelector(selector) &&
        (action !== "pan" || svg.getAttribute("viewBox") !== before)
      );
    };
    do {
      if (performance.now() - released > 15000)
        throw Error(name + " timed out: " + location.href + " " + document.querySelector("#loading").textContent);
      await next();
    } while (!correct());
    await new Promise((resolve) => setTimeout(resolve, 0));
    const end = performance.now();
    const preview = [...previews, ...observer.takeRecords()].find(
      (entry) => entry.identifier === "destination" && entry.renderTime >= start && entry.renderTime <= end
    );
    const resources = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")]
      .filter((e) => e.startTime >= start && e.responseEnd <= end && e.name.startsWith(location.origin))
      .map((e) => ({
        file: new URL(e.name).pathname,
        encoded: e.encodedBodySize,
        decoded: e.decodedBodySize,
        wire: e.transferSize,
        start: e.startTime - start,
        finish: e.responseEnd - start,
        ttfb: e.responseStart - e.startTime
      }));
    return {
      name,
      ms: end - start,
      preview: preview && preview.renderTime - start,
      settleMs: end - released,
      frames,
      resources,
      fcp: action ? undefined : performance.getEntriesByName("first-contentful-paint")[0]?.startTime,
      active: map().querySelectorAll("*").length,
      mounted: viewport.querySelectorAll("svg *").length,
      sheet: map().dataset.sheet,
      box: map().getAttribute("viewBox")
    };
  };
}

async function trial(browser, device, sample) {
  const limited = device === "constrained" || device === "cpu";
  const upper = device === "desktop" ? "ny-geographic-11800" : "ny-geographic-7200",
    lower = device === "desktop" ? "ny-geographic-7200" : "ny-geographic-4400";
  const page = await browser.newPage({ viewport: profiles[device], baseURL, httpCredentials });
  const cdp = await page.context().newCDPSession(page);
  if (limited) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 3 });
    if (device === "constrained") await cdp.send("Network.emulateNetworkConditions", network);
    await page.addInitScript(() => Object.defineProperty(navigator, "deviceMemory", { value: 2 }));
  }
  await page.addInitScript(instrument);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const run = async (...args) => {
    const row = await page.evaluate((args) => window.measureAction(...args), args);
    if (row.name === "cold projection" || row.name === "cold zone") {
      const prefix = row.name === "cold zone" ? "/dc-" : "/ny-geographic-";
      if (!row.resources.some((file) => file.file.includes(prefix) && file.file.endsWith(".svg") && file.wire > 0))
        throw Error("Missing cold vector transfer for " + row.name);
    }
    // Forcing collection affects the next action. Keep these trials separate
    // from the latency report and record the sampling method in its header.
    if (heapMode) await cdp.send("HeapProfiler.collectGarbage");
    const heap = await cdp.send("Runtime.getHeapUsage");
    log({ device, sample, ...row, heap: heap.usedSize, embedder: heap.embedderHeapUsedSize });
  };
  const sheet = (id) => '#map[data-ready] > svg[data-sheet^="' + id + '"]';
  const open = async (name, hash, id) => {
    await page.goto("about:blank");
    await page.goto("/map/ny/" + hash, { waitUntil: "domcontentloaded" });
    await run(name, sheet(id));
  };
  const zone = async (name, id, title) => {
    await page.locator("#zone").click();
    await page.getByRole("menuitem", { name: title }).evaluate((button) => (button.dataset.bench = "destination"));
    await run(name, sheet(id + "-schematic-"), "press", '[data-bench="destination"]');
  };
  try {
    // The previous version can mark the embedded desktop preview ready
    // before a phone has received its native 1030 sheet.
    const overview = device === "desktop" ? "ny-schematic-555" : "ny-schematic-1030";
    await open("overview", "", overview);
    await run("cold projection", sheet("ny-geographic-"), "press", "#geographic");
    await run("warm projection", sheet(overview), "press", "#schematic");
    await zone("cold zone", "dc", "DMV & Baltimore");
    await zone("warm zone", "ny", "Tri-State Area");
    await open("warm overview", "", overview);
    const detail = "#view=geographic&lon=-73.977056&lat=40.752998&s=11800";
    // An isolated detail visit uses a new HTTP cache. Do not count cached
    // script and catalog reads from the preceding navigation as cold starts.
    await cdp.send("Network.clearBrowserCache");
    await open("Grand Central", detail, upper);
    if (limited) await cdp.send("Memory.simulatePressureNotification", { level: "moderate" });
    await run("unseen pan", sheet(upper), "pan", 2400);
    await run("return pan", sheet(upper), "pan", -2400);
    await run("zoom out", sheet(lower), "zoom", 200);
    await run("zoom in", sheet(upper), "zoom", -200);
    await run("station", "#map #pin", "station");
    await page
      .locator("#detail .serviceGroup button")
      .first()
      .evaluate((button) => (button.dataset.bench = "line"));
    await run("service", "#map #selection", "press", '[data-bench="line"]');
    await open("Newark Penn", "#view=geographic&lon=-74.164554&lat=40.734221&s=11800", upper);
    await open("Hicksville", "#view=geographic&lon=-73.528533&lat=40.767175&s=11800", upper);
    await open(
      "diagram",
      "#view=schematic&lon=0.805&lat=0.551&s=4400",
      device === "desktop" ? "ny-schematic-4400" : "ny-schematic-2700"
    );
    if (errors.length) throw Error(errors.join("\n"));
  } finally {
    await page.close();
  }
}

if (!Number.isSafeInteger(Number(count)) || Number(count) <= 0) throw Error("Expected a positive trial count");
if (profile !== "all" && !Object.hasOwn(profiles, profile)) throw Error("Unknown benchmark profile");
try {
  for (const device of Object.keys(profiles)) {
    if (profile !== "all" && profile !== device) continue;
    const browser = await chromium.launch({ args: device === "constrained" || device === "cpu" ? args : [] });
    try {
      log({
        root,
        device,
        heapMode,
        count: Number(count),
        browser: browser.version(),
        os: release(),
        cpu: cpus()[0].model,
        node: process.version,
        viewport: profiles[device]
      });
      for (let n = 1; n <= Number(count); n++) await trial(browser, device, n);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server?.close();
}
