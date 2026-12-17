// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Build and test one checkout. Never combine a remote preview with local source maps. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

if (process.env.RAILMAP_URL) throw new Error("Unset RAILMAP_URL to measure the local build");
const raw = resolve("coverage/raw");
rmSync(raw, { recursive: true, force: true });
mkdirSync(raw, { recursive: true });

async function run(command, args, extra = {}) {
  const child = spawn(command, args, { stdio: "inherit", env: { ...process.env, ...extra } });
  const [status, signal] = await once(child, "close");
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${signal ?? status})`);
}

// Only the build writes dist/. All three consumers can read the same output
// concurrently. Keep one build, one Chromium install and one set of source maps.
const record = { NODE_V8_COVERAGE: raw, RAILMAP_COVERAGE: "1" };
const browserScript = (...args) =>
  run(process.execPath, ["--import", "./tests/build-browser.mjs", ...args], record);
await Promise.all([run("tsc", ["--noEmit"]), browserScript("scripts/build.mjs")]);
async function scenarios() {
  await run(process.execPath, ["tests/scenarios.mjs"], { RAILMAP_COVERAGE: "1" });
  await Promise.all([
    run(process.execPath, [".generated/compiler/geometry.js"], record),
    run("playwright", ["test"], { RAILMAP_COVERAGE: "1" })
  ]);
}
await Promise.all([
  run(process.execPath, ["tests/runtime.mjs"], record),
  browserScript("scripts/inspect.mjs", ".local/coverage"),
  scenarios()
]);
await import("./report.mjs");
