// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Build scripts pass callbacks to page.evaluate(). Node never enters those
 * functions, so its own V8 results show zero hits even when Chromium ran them.
 * This preload runs only in coverage builds. Match each executed function to
 * its unique, byte-for-byte source and translate its offsets back to the file
 * before merging Chromium and Node counters. Discard serialized arguments.
 */
import { chromium } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function record(page, callbacks) {
  const scripts = await page.coverage.stopJSCoverage();
  const result = [];
  const files = [
    "scripts/downloads.mjs",
    "scripts/inspect.mjs",
    "scripts/measure.mjs",
    "scripts/tiles.mjs",
    ".generated/generate.js"
  ];
  for (const file of files) {
    const url = new URL("../" + file, import.meta.url);
    const text = await readFile(url, "utf8");
    const functions = [];
    for (const { source, functions: ranges } of scripts) {
      if (!callbacks.has(source)) continue;
      const offset = text.indexOf(source);
      if (offset < 0 || offset !== text.lastIndexOf(source)) continue;
      // The first record is the anonymous script wrapping the expression.
      for (const fn of ranges.slice(1)) {
        functions.push({
          ...fn,
          ranges: fn.ranges.map(({ startOffset, endOffset, count }) => ({
            startOffset: startOffset + offset,
            endOffset: endOffset + offset,
            count
          }))
        });
      }
    }
    if (functions.length) result.push({ scriptId: String(result.length), url: url.href, functions });
  }
  if (!result.length) throw new Error("No build callback matched a Chromium coverage range");
  await writeFile(join(process.env.NODE_V8_COVERAGE, `build-browser-${randomUUID()}.json`), JSON.stringify({ result }));
}

const launch = chromium.launch.bind(chromium);
chromium.launch = async (...args) => {
  const browser = await launch(...args);
  const pages = new Map();
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (...options) => {
    const page = await newPage(...options);
    const callbacks = new Set();
    await page.coverage.startJSCoverage({ reportAnonymousScripts: true });
    const evaluate = page.evaluate.bind(page);
    page.evaluate = (fn, ...params) => {
      callbacks.add(fn.toString());
      return evaluate(fn, ...params);
    };
    pages.set(page, callbacks);
    const close = page.close.bind(page);
    page.close = async (...params) => {
      if (pages.delete(page)) await record(page, callbacks);
      return close(...params);
    };
    return page;
  };
  const close = browser.close.bind(browser);
  browser.close = async (...options) => {
    try {
      for (const [page, callbacks] of pages) await record(page, callbacks);
    } finally {
      await close(...options);
    }
  };
  return browser;
};
