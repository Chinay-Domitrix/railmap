// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "./fixtures";

async function choose(page: Page, name: string) {
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("menuitemradio", { name }).click();
}

test("system appearance follows the OS, while a saved preference paints before hydration", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/map/ny/");
  const root = page.locator("html");
  const paper = page.locator('#map [fill="#fff"]').first();
  const borders = page.locator('#map #paper[clip-path="url(#coverage)"] [data-borders]');
  await expect(borders).toHaveCSS("stroke", "rgb(145, 167, 187)");
  await expect(page.locator("#legend")).toContainText("State border");
  await expect(paper).toHaveCSS("fill", "rgb(27, 41, 56)");
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(paper).toHaveCSS("fill", "rgb(255, 255, 255)");
  await expect(borders).toHaveCSS("stroke", "rgb(115, 135, 152)");
  const original = await page.locator("#map > svg").elementHandle();
  await choose(page, "Dark");
  expect(await original.evaluate((node) => node === document.querySelector("#map > svg"))).toBe(true);
  await expect(root).toHaveAttribute("data-theme", "dark");

  await page.route("**/assets/index-*.js", (route) => route.abort(), { times: 1 });
  await page.reload();
  await expect(page.locator("header")).toHaveCSS("background-color", "rgb(23, 35, 49)");
  await expect(paper).toHaveCSS("fill", "rgb(27, 41, 56)");
  await page.reload();
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await choose(page, "Light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await choose(page, "System");
  await expect(root).toHaveAttribute("data-theme", "dark");
});

test("dark geographic maps keep mask luminance, preview and exported colors in another city", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/map/ny/#view=geographic");
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await choose(page, "Dark");
  await page.locator("#zone").click();
  const preview = page.waitForResponse(/dc-geographic-\d+-dark\.webp$/);
  await page.getByRole("menuitem", { name: "DMV & Baltimore" }).click();
  expect((await preview).ok()).toBe(true);
  await expect(page.locator("#map[data-ready] > svg")).toHaveAttribute("data-sheet", /^dc-geographic-/);
  await expect(page.locator("#map mask path").first()).toHaveCSS("fill", "rgb(255, 255, 255)");
  // A prepared sheet prefixes its coverage clip with the zone, projection and scale.
  const border = page.locator('#map [clip-path$="coverage)"] [data-borders]');
  await expect(border).toHaveCSS("stroke", "rgb(145, 167, 187)");
  await expect(border).toHaveCSS("pointer-events", "none");
  await expect(page.locator("#map [fill-rule]").first()).toHaveCSS("fill", "rgb(27, 41, 56)");
  await page.locator("#export").click();
  await page.getByText("Current view", { exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SVG" }).click();
  const source = await readFile(await (await pending).path(), "utf8");
  expect(source).toContain(await border.getAttribute("d"));
  expect(
    await page.evaluate(async (source) => {
      const image = new Image();
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
      await image.decode();
      // Rail strokes and labels can reach any edge. Count actual opaque land
      // and water pixels across the viewport, excluding the optional footer.
      const ctx = new OffscreenCanvas(390, 640).getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, 390, 640).data;
      let paper = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const rgb = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
        if (pixels[i + 3] === 255 && (rgb === 0x1b2938 || rgb === 0x0c3e54)) paper++;
      }
      return paper / (390 * 640);
    }, source)
  ).toBeGreaterThan(0.6);
});

test("appearance remains usable on a small screen when storage is blocked", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 580 });
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage blocked");
      }
    });
  });
  await page.goto("/map/ny/");
  await expect(page.locator("#map[data-ready]")).toBeVisible();
  await choose(page, "Dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#export")).toBeInViewport({ ratio: 1 });
});
