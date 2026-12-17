// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { test, expect, type Page } from "./fixtures";
import { readFile } from "node:fs/promises";

/** Decode with Chromium, independently of the encoder. A correct file
 * signature alone cannot detect a wrong stride, channel order or alpha. */
async function expectLosslessJxl(page: Page, pngUrl: string, jxlUrl: string) {
  const mismatch = await page.evaluate(
    async ([png, jxl]) => {
      async function decode(url: string) {
        const image = await createImageBitmap(await (await fetch(url)).blob());
        const { width, height } = image;
        const context = new OffscreenCanvas(width, height).getContext("2d")!;
        context.drawImage(image, 0, 0);
        image.close();
        const pixels = context.getImageData(0, 0, width, height).data;
        return { width, height, rgba: new Uint32Array(pixels.buffer) };
      }
      const [original, decoded] = await Promise.all([decode(png), decode(jxl)]);
      if (original.width !== decoded.width || original.height !== decoded.height) return "Image dimensions";
      const index = original.rgba.findIndex((pixel, i) => pixel !== decoded.rgba[i]);
      return index < 0 ? null : `Pixel at ${index % original.width}, ${Math.floor(index / original.width)}`;
    },
    [pngUrl, jxlUrl]
  );
  expect(mismatch).toBeNull();
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => console.log(e));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(msg.text());
  });
  await page.goto("/");
  await expect(page.locator("#map[data-ready]>svg")).toBeVisible();
});

test("navigate, inspect rail systems and restore a filtered view", async ({ page }, info) => {
  await page.screenshot({ path: info.outputPath("initial.png") });
  const map = page.locator("#map");
  const zoom = () => Number(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("s"));
  const first = zoom();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(zoom).toBeGreaterThan(first);
  await page.getByRole("button", { name: "Fit full network" }).click();
  await expect.poll(zoom).toBeLessThan(first);
  await expect(map.locator("text").filter({ hasText: "Montauk" })).toBeVisible();
  await page.getByRole("button", { name: "Hide Amtrak" }).click();
  await expect(map.locator('[data-route^="amtrak"]:visible')).toHaveCount(0);
  await page.getByRole("switch").click();
  await expect(map.locator("text[data-st]:visible")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Show Amtrak" })).toBeVisible();
  await page.getByRole("switch").click();
  await page.getByRole("button", { name: "PATH", exact: true }).click();
  await page.locator("#detail").getByText("Newark – World Trade Center", { exact: true }).click();
  await expect(page.locator("#detail")).toContainText("Harrison");
  await page.getByRole("button", { name: "Close details" }).click();
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("Penn Station");
  await page.keyboard.press("Enter");
  await expect(page.locator("#detail")).toContainText("Northeast Regional");
  await expect(page.locator("#detail")).toContainText("Long Island Rail Road");
  await expect(page.locator("#detail")).toContainText("NJ Transit");
  await page.keyboard.press("Escape");
  await expect(page.locator("#detail")).toBeHidden();
});
test("keyboard search reports its state and dismisses without selecting a station", async ({ page }) => {
  const search = page.getByRole("combobox");
  await expect(search).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("/");
  await expect(search).toHaveAttribute("aria-expanded", "true");
  await search.fill("Penn");
  const options = page.getByRole("option");
  await expect(options.first()).toContainText("Penn Station");
  await search.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("data-highlighted");
  await search.press("Escape");
  await expect(search).toHaveAttribute("aria-expanded", "false");
  await expect(search).toHaveValue("");
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(page.locator("#detail")).toBeHidden();
});

test("downloads self-contained vector and correctly encoded raster files", async ({ page }, info) => {
  await page.getByRole("button", { name: "Fit full network" }).click();
  await expect(page.locator("#map #coverage")).toHaveCount(1);
  for (const ext of ["svg", "png", "jpeg", "jxl"]) {
    await page.locator("#export").click();
    await page.getByText("Current view", { exact: true }).click();
    await page.getByRole("radio", { name: ext.toUpperCase() }).click();
    if (ext !== "svg") await page.locator("select").selectOption("1");
    const pending = page.waitForEvent("download", { timeout: 20000 });
    await page.getByRole("button", { name: "Download " + ext.toUpperCase() }).click();
    const dl = await pending;
    expect(dl.suggestedFilename()).toBe("railmap-ny." + ext);
    const path = info.outputPath("map." + ext);
    await dl.saveAs(path);
    const bytes = await readFile(path);
    expect(bytes.length).toBeGreaterThan(10000);
    if (ext === "svg") {
      const svg = bytes.toString();
      expect(svg).toContain("data:font/woff2;base64,");
      expect(svg).toContain("Montauk");
      expect(svg).not.toContain('id="targets"');
      expect(
        await page.evaluate(
          (s) => !new DOMParser().parseFromString(s, "image/svg+xml").querySelector("parsererror"),
          svg
        )
      ).toBe(true);
    } else if (ext === "png") expect(bytes.subarray(0, 8).toString("hex")).toEqual("89504e470d0a1a0a");
    else if (ext === "jpeg") expect(bytes.subarray(0, 2).toString("hex")).toEqual("ffd8");
    else expect(bytes.subarray(0, 2).toString("hex")).toEqual("ff0a");
  }
  const imageUrl = async (ext: string) =>
    `data:image/${ext};base64,${await readFile(info.outputPath("map." + ext), "base64")}`;
  await expectLosslessJxl(page, await imageUrl("png"), await imageUrl("jxl"));
});

test("both full-network JPEG XL posters match their PNG pixels", async ({ page }) => {
  for (const view of ["schematic", "geographic"]) {
    const poster = "/downloads/railmap-ny-" + view;
    await expectLosslessJxl(page, poster + ".png", poster + ".jxl");
  }
});
test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("search, labels and station card", async ({ page }) => {
    await expect(page.locator("#layerBody")).toBeHidden();
    await page.locator("#searchMobile").click();
    await page.getByRole("combobox").fill("Grand Central");
    await page.getByRole("option").first().click();
    await expect(page.locator("#detail h2")).toHaveText("Grand Central");
    await expect(page.locator("#detail")).toContainText("Metro-North Railroad");
    await page.getByRole("button", { name: "Close details" }).click();
    await page.locator("#layers").click();
    await page.locator("#labels").click();
    await expect(page.locator("#map text[data-st]:visible")).toHaveCount(0);
  });
});

test("About links to the source and serves the license and additional term verbatim", async ({ page }) => {
  await page.getByRole("button", { name: "About Railmap" }).click();
  const about = page.getByRole("dialog", { name: "About Railmap" });
  await expect(about.getByRole("link", { name: "Source code" })).toHaveAttribute(
    "href",
    "https://github.com/Chinay-Domitrix/railmap"
  );
  for (const [name, file] of [
    ["GNU AGPL v3", "LICENSE.md"],
    ["Non-endorsement", "NOTICE.md"]
  ]) {
    const link = about.getByRole("link", { name });
    const response = await page.request.get(await link.evaluate((a: HTMLAnchorElement) => a.href));
    expect(response.ok()).toBe(true);
    expect(await response.text()).toBe(await readFile(file, "utf8"));
  }
});

test("map and network key are present without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 1440, height: 900 }
  });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("#map>svg")).toBeVisible();
    await expect(page.locator("#map text").filter({ hasText: "Grand Central" })).toBeVisible();
    await expect(page.locator("#networks .network")).toHaveCount(9);
    await expect(page.locator("header #modes")).toBeVisible();
    await expect(page.locator("#loading")).toBeHidden();
  } finally {
    await context.close();
  }
});

test("the map style switch fits between the logo and zone and follows tablet rotation", async ({ page }) => {
  const modes = page.locator("#modes");
  await expect(modes).toHaveCount(1);
  for (const [width, height] of [
    [1440, 900],
    [1141, 730],
    [1024, 768],
    [930, 640],
    [768, 560]
  ]) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const search = box("#searchbox").width ? box("#searchbox") : box("#searchMobile");
      return {
        inHeader: box("#modes").top >= 0 && box("#modes").bottom <= box("header").bottom,
        ordered: box("#home").right < box("#modes").left && box("#modes").right < box("#zone").left,
        roomForSearch: box("#zone").right < search.left && search.right < box("#info").left,
        exportFits: box("#export").right <= innerWidth && box("#export span").height < 24
      };
    });
    for (const [check, ok] of Object.entries(layout)) expect(ok, check + " at " + width).toBe(true);
  }
  await page.locator("#searchMobile").click();
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator("#geographic").click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-geographic-/);
  for (const [width, height] of [
    [768, 1024],
    [1024, 1366],
    [844, 390],
    [390, 844]
  ]) {
    await page.setViewportSize({ width, height });
    await expect(modes).toBeVisible();
    expect((await modes.boundingBox())!.y).toBeGreaterThan(height - 90);
    await expect(page.locator("#geographic")).toHaveAttribute("aria-pressed", "true");
  }
  await page.locator("#schematic").click();
  await expect(page.locator("#map > svg")).toHaveAttribute("data-sheet", /^ny-schematic-/);
});

test("full-network maps download directly and geographic mode retains selection", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (req) => requests.push(req.url()));
  for (const ext of ["svg", "png", "jpeg", "jxl"]) {
    await page.locator("#export").click();
    await page.getByRole("radio", { name: ext.toUpperCase() }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download " + ext.toUpperCase() }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("railmap-ny-schematic." + ext);
    expect(await file.failure()).toBeNull();
    const bytes = await readFile(await file.path());
    const built = await readFile("dist/downloads/railmap-ny-schematic." + ext);
    expect(bytes.equals(built)).toBe(true);
  }
  expect(requests.some((url) => url.endsWith(".wasm") || url.includes("jxl.worker-"))).toBe(false);
  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("Grand Central");
  await page.getByRole("option").first().click();
  await page.locator("#geographic").click();
  await expect(page.locator('#map svg[data-sheet^="ny-geographic"] #pin')).toHaveCount(1);
  await expect(page.locator("#detail h2")).toHaveText("Grand Central");
  await expect(page.locator("#scale")).toBeVisible();
  await page.locator("#schematic").click();
  await expect(page.locator('#map svg[data-sheet^="ny-schematic"] #pin')).toHaveCount(1);
});

test("the networks panel keeps its width and the interchange marker is horizontal", async ({ page }) => {
  for (const width of [1440, 800, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const panel = page.locator("#panel");
    const before = (await panel.boundingBox())!.width;
    await page.locator("#layers").click();
    await expect.poll(async () => (await panel.boundingBox())!.width).toBe(before);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const marker = await page.locator("#legend .transfer").boundingBox();
  expect(marker!.width).toBeGreaterThan(marker!.height);
});

test("full-network framing keeps the ends of rotated station labels visible", async ({ page }) => {
  for (const [width, height] of [
    [2560, 1600],
    [1920, 1080],
    [1366, 768],
    [1024, 768],
    [390, 844]
  ]) {
    await page.setViewportSize({ width, height });
    if (width < 700 && (await page.locator("#layerBody").isVisible())) await page.locator("#layers").click();
    await page.locator("#fit").click();
    await page.waitForFunction(() => {
      const scale = Number(new URLSearchParams(location.hash.slice(1)).get("s"));
      const levels = [245, 390, 555, 700, 1030, 1650, 2700, 4400];
      const nearest = levels.reduce((a, b) =>
        Math.abs(Math.log(a / scale)) < Math.abs(Math.log(b / scale)) ? a : b
      );
      return document.querySelector("#map svg")?.getAttribute("data-sheet") === "ny-schematic-" + nearest;
    });
    // An empty sheet would also have an empty list of clipped names.
    await expect(page.locator("#map text[data-st]").first()).toBeVisible();
    await expect
      .poll(
        () =>
          page.locator("#map").evaluate((el) => {
            const map = el.getBoundingClientRect();
            const tools = document.querySelector("#mapTools")!.getBoundingClientRect();
            const names = [...el.querySelectorAll("text[data-st]")];
            return names
              .filter((n) => {
                const b = n.getBoundingClientRect();
                return (
                  b.left < map.left ||
                  b.right > map.right ||
                  b.top < map.top ||
                  b.bottom > map.bottom ||
                  (b.right > tools.left && b.bottom > tools.top)
                );
              })
              .map((n) => n.textContent);
          }),
        { message: "clipped stations at " + width }
      )
      .toEqual([]);
  }
});
