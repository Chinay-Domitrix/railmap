// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Measure the bundled Inter font once per zone in Chromium. Using a large
 * nominal size preserves fractional advance widths when the layout is scaled.
 * Include both halves of potential line breaks, so placement can stay a
 * synchronous, build-only calculation. No canvas or metric table ships.
 */
import { chromium } from "@playwright/test";
import type { TextWidth } from "../src/labels";

/**
 * Read base64 WOFF2 bytes and return a synchronous width lookup in pixels.
 * Supply every spelling that may reach LabelLayout, including abbreviations.
 * An unknown string or weight throws so a missing metric fails the build.
 */
export async function measureFont(font: string, names: string[]): Promise<TextWidth> {
  const strings = new Set(names);
  for (const name of names) {
    for (const match of name.matchAll(/ /g)) {
      strings.add(name.slice(0, match.index));
      strings.add(name.slice(match.index + 1));
    }
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(
      `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font});font-weight:100 900}</style>`
    );
    const advances = await page.evaluate(
      async (names) => {
        const context = document.createElement("canvas").getContext("2d")!;
        const result: Record<string, number> = {};
        for (const weight of [570, 640, 720, 760]) {
          const face = weight + " 100px Inter";
          await document.fonts.load(face);
          context.font = face;
          for (const text of names) result[weight + "/" + text] = context.measureText(text).width / 100;
        }
        return result;
      },
      [...strings]
    );
    return (name, weight, size) => {
      const advance = advances[weight + "/" + name];
      if (advance === undefined) throw Error("Missing font measurement for " + weight + " " + name);
      return advance * size;
    };
  } finally {
    await browser.close();
  }
}
