// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Chromium's page coverage excludes dedicated workers. Run the exact compiled
 * worker under Node as well. A local fetch adapter serves only its bundled
 * WASM file, and the browser tests independently verify the decoded pixels.
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { encodeJxl } from "../src/jxl.ts";
import vite from "../vite.config.ts";
import playwright from "../playwright.config.ts";

test("local coverage builds use their own preview and preserve source locations", () => {
  assert.equal(vite.build.sourcemap, true);
  assert.equal(playwright.webServer.url, playwright.use.baseURL);
});

test("the inspection tool rejects paths outside its capture directories", () => {
  for (const args of [["../unexpected"], [".local/before", "other"]]) {
    const child = spawnSync(process.execPath, ["scripts/inspect.mjs", ...args], { encoding: "utf8" });
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /Expected one of/);
  }
});

test("release configuration keeps source maps private and forwards relevant build warnings", async () => {
  const saved = process.env.RAILMAP_COVERAGE;
  delete process.env.RAILMAP_COVERAGE;
  try {
    const { default: release } = await import("../vite.config.ts?release");
    assert.equal(release.build.sourcemap, false);
    assert.notEqual(release.build.minify, false);
    const warnings = [];
    const warn = (warning) => warnings.push(warning.message);
    const handle = release.build.rolldownOptions.onwarn;
    handle({ code: "MODULE_LEVEL_DIRECTIVE", message: "use client" }, warn);
    handle({ code: "MODULE_LEVEL_DIRECTIVE", message: "unexpected directive" }, warn);
    handle({ code: "UNRESOLVED_IMPORT", message: "missing import" }, warn);
    assert.deepEqual(warnings, ["unexpected directive", "missing import"]);
  } finally {
    process.env.RAILMAP_COVERAGE = saved;
  }
});

test("invalid dimensions are rejected before the encoder allocates memory", async () => {
  for (const [width, height] of [
    [1.5, 1],
    [1, NaN],
    [0, 1],
    [1, -1],
    [2, 2]
  ]) {
    await assert.rejects(encodeJxl(assert.fail, new Uint8Array(4), width, height), RangeError);
  }
});

test("the worker returns a transferable codestream or an error, never a partial image", async (t) => {
  const assets = await readdir("dist/assets");
  const worker = assets.find((file) => file.startsWith("jxl.worker-") && file.endsWith(".js"));
  const wasm = assets.find((file) => file.endsWith(".wasm"));
  assert.ok(worker && wasm);
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "/assets/" + wasm);
    return new Response(await readFile("dist/assets/" + wasm), {
      headers: { "Content-Type": "application/wasm" }
    });
  });
  const replies = [];
  globalThis.self = { postMessage: (...args) => replies.push(args) };
  await import("../dist/assets/" + worker);
  const pixel = { width: 1, height: 1, data: new Uint8ClampedArray([12, 34, 56, 255]) };
  await self.onmessage({ data: pixel });
  const [buffer, options] = replies.shift();
  assert.ok(buffer instanceof ArrayBuffer);
  assert.equal(options.transfer[0], buffer);
  assert.deepEqual([...new Uint8Array(buffer, 0, 2)], [255, 10]);
  await self.onmessage({ data: { ...pixel, height: 0 } });
  assert.match(replies.shift()[0].error, /Invalid JPEG XL pixel dimensions/);
});
