// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Run build tools and Workers under Node with isolated files and bindings.
 * Chromium's page coverage excludes dedicated workers, so the export tests
 * also load the compiled encoder with a local adapter for its WASM file.
 */
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import gate from "../scripts/check-worker.mjs";
import { project, scaleBar } from "../src/geo.ts";
import { encodeJxl } from "../src/jxl.ts";
import vite from "../vite.config.ts";
import playwright from "../playwright.config.ts";

test("rollouts retain the last published atlas and chunks across failed attempts", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "railmap-rollout-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const run = (action) => spawnSync(process.execPath, [resolve("scripts/release.mjs"), action], { cwd });
  assert.notEqual(run("unrecognized").status, 0);
  for (const version of ["one", "failed", "two", "three"]) {
    const output = join(cwd, "dist");
    await rm(output, { recursive: true, force: true });
    for (const folder of ["assets", "atlas"]) {
      await mkdir(join(output, folder), { recursive: true });
      await writeFile(join(output, folder, version), version);
    }
    assert.equal(run("prepare").status, 0);
    const expected = version === "one" ? ["one"] : [version === "three" ? "two" : "one", version].sort();
    for (const folder of ["assets", "atlas"]) {
      assert.deepEqual((await readdir(join(output, folder))).sort(), expected);
    }
    if (version !== "failed") {
      assert.equal(run("published").status, 0);
      assert.notEqual(run("published").status, 0);
    }
  }
});

/** Use the actual issuer in a disposable checkout. CI never reads a live credential. */
async function checkCredential(t) {
  const cwd = await mkdtemp(join(tmpdir(), "railmap-checks-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const issue = () => spawnSync(process.execPath, [resolve("scripts/create-check-credential.mjs")], { cwd });
  const start = Date.now();
  assert.equal(issue().status, 0);
  assert.notEqual(issue().status, 0);
  const directory = join(cwd, ".local/checks");
  const client = join(directory, ".env");
  const server = join(directory, ".dev.vars");
  for (const path of [directory, client, server]) {
    assert.equal((await stat(path)).mode & 0o077, 0);
  }
  const { RAILMAP_CHECK_PASSWORD: password } = parseEnv(await readFile(client, "utf8"));
  const verifier = await readFile(server, "utf8");
  const secrets = parseEnv(verifier);
  assert.equal(Buffer.from(password, "base64url").length, 32);
  assert.ok(!verifier.includes(password));
  const issued = Number(secrets.CHECK_EXPIRES) - 365 * 86400000;
  assert.ok(start <= issued && issued <= Date.now());
  return { auth: "Basic " + Buffer.from("railmap:" + password).toString("base64"), secrets };
}

test("the check Worker grants read access only to the Railmap binding", async (t) => {
  const origin = "https://railmap-checks.chinay.workers.dev";
  const { auth, secrets } = await checkCredential(t);
  const calls = [];
  const env = {
    ...secrets,
    RAILMAP: {
      async fetch(request) {
        calls.push(request);
        return new Response(request.method === "HEAD" ? null : "drawing", {
          headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public" }
        });
      }
    }
  };
  const send = (authorization, method = "GET", base = origin, settings = env) => {
    const headers = new Headers({ Cookie: "local=only" });
    if (authorization) headers.set("Authorization", authorization);
    return gate.fetch(new Request(base + "/zones/map.svg?level=1", { headers, method }), settings);
  };

  const anonymous = await send();
  assert.equal(anonymous.status, 401);
  assert.match(anonymous.headers.get("WWW-Authenticate"), /^Basic /);
  assert.equal((await send("Basic invalid")).status, 401);
  assert.equal((await send(auth, "GET", origin, { ...env, CHECK_EXPIRES: "0" })).status, 401);
  assert.equal((await send(auth, "GET", origin, { ...env, CHECK_EXPIRES: undefined })).status, 401);
  assert.equal((await send(auth, "GET", origin, { ...env, CHECK_AUTH_SHA256: undefined })).status, 401);
  assert.equal((await send(auth, "GET", "https://example.org")).status, 404);
  assert.equal((await send(auth, "POST")).status, 405);
  assert.equal(calls.length, 0);

  const response = await send(auth);
  assert.equal(await response.text(), "drawing");
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("Content-Type"), "image/svg+xml");
  assert.equal((await send(auth, "HEAD")).status, 200);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["GET", "HEAD"]
  );
  for (const call of calls) {
    assert.equal(call.url, "https://railmap.chinay.dev/zones/map.svg?level=1");
    assert.equal(call.redirect, "manual");
    assert.equal(call.headers.has("Authorization"), false);
    assert.equal(call.headers.has("Cookie"), false);
  }
});

test("a geographic camera corrects the scale bar for latitude", () => {
  const camera = { width: 1366, height: 840, scale: 6900 };
  // At 60 degrees north the same Mercator distance spans half as many miles.
  const bar = (latitude) => scaleBar({ ...camera, center: project([0, latitude]) });
  assert.deepEqual(bar(0), { label: "1 mi", length: 100 });
  assert.deepEqual(bar(60), { label: "0.5 mi", length: 100 });
});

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

test("the encoder has no writable files or streams", async () => {
  const inspectImports = async ({ wasi_snapshot_preview1: wasi }) => {
    for (const operation of ["fd_close", "fd_seek", "fd_write"]) {
      assert.equal(wasi[operation](1), 8, operation + " must return EBADF");
    }
    throw new Error("Stopped before initialization");
  };
  await assert.rejects(encodeJxl(inspectImports, new Uint8Array(4), 1, 1), /Stopped before initialization/);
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

/** Run failed and cached builds against disposable files, never the release tree. */
test("the poster build rejects a bad digest and reuses verified raster files", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "railmap-exports-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const render = () =>
    spawnSync(process.execPath, ["--import", resolve("tests/build-browser.mjs"), resolve("scripts/downloads.mjs")], {
      cwd,
      encoding: "utf8"
    });
  const vendor = join(cwd, "vendor/libjxl");
  await mkdir(vendor, { recursive: true });
  await cp("vendor/libjxl/encoder.wasm", join(vendor, "encoder.wasm"));
  await writeFile(join(vendor, "encoder.sha256"), "incorrect");
  assert.match(render().stderr, /libjxl checksum mismatch/);
  await cp("vendor/libjxl/encoder.sha256", join(vendor, "encoder.sha256"));
  const downloads = join(cwd, "dist/downloads");
  await mkdir(downloads, { recursive: true });
  await mkdir(join(cwd, "src"));
  await cp("src/jxl.ts", join(cwd, "src/jxl.ts"));
  await writeFile(
    join(downloads, "small.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="10" cy="10" r="7"/></svg>'
  );
  const cold = render();
  assert.equal(cold.status, 0, cold.stderr);
  assert.match(cold.stdout, /Prebuilt small.svg/);
  const original = await readFile(join(downloads, "small.png"));
  await writeFile(join(downloads, "small.png"), "incomplete");
  const warm = render();
  assert.equal(warm.status, 0, warm.stderr);
  assert.doesNotMatch(warm.stdout, /Prebuilt/);
  assert.deepEqual(await readFile(join(downloads, "small.png")), original);
  // A destination error must propagate. Treating it like a cache miss
  // would regenerate three rasters without fixing the bad destination.
  await rm(join(downloads, "small.png"));
  await mkdir(join(downloads, "small.png"));
  assert.match(render().stderr, /EISDIR/);
});

test("the coast validator identifies the station submerged by a bad drawing", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "railmap-shore-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const write = async (path, value) => writeFile(join(cwd, path), JSON.stringify(value));
  await mkdir(join(cwd, "dist/zones"), { recursive: true });
  await mkdir(join(cwd, "public/zones"), { recursive: true });
  const font = "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2";
  await cp(font, join(cwd, font));
  await write("dist/zones/index.json", [{ id: "test", paper: "paper.json" }]);
  await write("public/zones/paper.json", { coast: ["M0 0H100V100H0Z"], islands: [] });
  await write("dist/zones/test-index.json", {
    schematic: { rail: { stations: [{ name: "Sunken stop", xy: [0.05, 0.05] }] } }
  });
  const result = spawnSync(
    process.execPath,
    ["--import", resolve("tests/build-browser.mjs"), resolve("scripts/measure.mjs")],
    { cwd, encoding: "utf8" }
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Schematic stations over water — Sunken stop/);
});

test("a remote preview skips starting a competing local server", async () => {
  process.env.RAILMAP_URL = "https://example.org";
  try {
    const { default: remote } = await import("../playwright.config.ts?remote");
    assert.equal(remote.webServer, undefined);
    assert.equal(remote.use.baseURL, process.env.RAILMAP_URL);
  } finally {
    delete process.env.RAILMAP_URL;
  }
});

test("encoder failures release each allocated slot and reject corrupt output ranges", async () => {
  for (const [slot, pointer, length, message] of [
    [0, 0, 0, /Not enough memory/],
    [8, 0, 0, /encoding failed/],
    [8, 0, 10, /Invalid JPEG XL output/],
    [8, 65530, 16, /Invalid JPEG XL output/]
  ]) {
    const memory = new WebAssembly.Memory({ initial: 1 });
    const freed = [];
    const instantiate = async () => ({
      exports: {
        memory,
        _initialize() {},
        malloc: () => slot,
        free: (address) => freed.push(address),
        JxlFastLosslessEncode() {
          new DataView(memory.buffer).setUint32(slot, pointer, true);
          return length;
        }
      }
    });
    await assert.rejects(encodeJxl(instantiate, new Uint8Array(4), 1, 1), message);
    assert.deepEqual(freed, [pointer, slot].filter(Boolean));
  }
});

test("a geographic-only zone builds a navigable map and measures every sheet", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "railmap-zone-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const zones = join(cwd, "public/zones");
  await mkdir(zones, { recursive: true });
  await mkdir(join(cwd, "dist"));
  const font = "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2";
  await cp(font, join(cwd, font));
  const write = (file, value) => writeFile(join(zones, file), JSON.stringify(value));
  const boundary = [
    [-75, 40],
    [-74, 40],
    [-74, 41],
    [-75, 41],
    [-75, 40]
  ];
  const path = [
    [-74.9, 40.4],
    [-74.2, 40.6]
  ];
  const zone = {
    id: "test",
    name: "Sample Coast",
    rail: "rail.json",
    coast: "coast.json",
    annotations: "labels.json",
    sourceNotes: "source.txt",
    center: [-74.5, 40.5],
    width: 1,
    boundary
  };
  await write("index.json", [zone]);
  await write("coast.json", [[boundary, [path[0], path[1], path[0]]]]);
  await write("labels.json", {
    labels: {},
    align: {},
    major: [],
    places: [["Outside", -80, 34, 0, 0]],
    water: [],
    minorNetworks: []
  });
  await write("rail.json", {
    date: "2026-01-01",
    networks: [{ id: "local", name: "Local", color: "#123456" }],
    stations: path.map((xy, i) => ({ xy, name: ["West", "East"][i], routes: ["coast"] })),
    routes: [{ id: "coast", name: "Coast", network: "local", paths: [path], stopSequences: [[0, 1]] }]
  });
  await writeFile(join(zones, "source.txt"), "Fixture");
  await cp("index.html", join(cwd, "dist/index.html"));
  for (const script of [".generated/generate.js", "scripts/measure.mjs"]) {
    const result = spawnSync(process.execPath, ["--import", resolve("tests/build-browser.mjs"), resolve(script)], {
      cwd,
      encoding: "utf8"
    });
    assert.equal(result.status, 0, result.stderr);
  }
  const catalog = JSON.parse(await readFile(join(cwd, "dist/zones/test-index.json"), "utf8"));
  assert.equal(catalog.schematic, undefined);
  assert.equal(catalog.geographic.rail.stations.length, 2);
  assert.equal(Object.keys(catalog.geographic.fitting).length, catalog.geographic.levels.length);
  const html = await readFile(join(cwd, "dist/map/test/index.html"), "utf8");
  assert.match(html, /test-geographic-555/);
  const hints = JSON.parse(/<script id="landings"[^>]*>([^<]*)/.exec(html)[1]);
  assert.deepEqual(hints.test.geographic.levels, catalog.geographic.levels);
  for (const level of catalog.geographic.levels) {
    const preview = await readFile(join(cwd, `dist/zones/test-geographic-${level}.webp`));
    assert.equal(preview.toString("ascii", 8, 12), "WEBP");
  }
  assert.doesNotMatch(html, /id="schematic"/);

  await writeFile(join(cwd, "dist/index.html"), "<main></main>");
  const malformed = spawnSync(process.execPath, [resolve(".generated/generate.js")], { cwd, encoding: "utf8" });
  assert.notEqual(malformed.status, 0);
  assert.match(malformed.stderr, /Could not embed the first map/);

  // Exercise the default capture directory without touching local review images.
  const projection = { ...catalog.geographic, levels: [555] };
  await writeFile(
    join(cwd, "dist/zones/ny-index.json"),
    JSON.stringify({ schematic: projection, geographic: projection })
  );
  for (const mode of ["schematic", "geographic"]) {
    await cp(join(cwd, "dist/zones/test-geographic-555.svg"), join(cwd, "dist/zones/ny-" + mode + "-555.svg"));
  }
  const inspection = spawnSync(process.execPath, [resolve("scripts/inspect.mjs")], { cwd, encoding: "utf8" });
  assert.equal(inspection.status, 0, inspection.stderr);
  assert.ok((await readdir(join(cwd, ".local/inspection"))).includes("geographic-555.png"));
});
