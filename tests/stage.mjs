// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Prepare the same two regions from either side of a comparison. Everything
 * stays in an ignored scratch directory. Publishing and R2 uploads are
 * separate, explicit operations described in docs/maintenance.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { stage, previewHost } from "./benchmark-host.mjs";

const [root, name, mode = "viewer"] = process.argv.slice(2);
const host = previewHost(name);
const dist = resolve(root, "dist");
const assets = stage + "/public";
const page = await readFile(dist + "/map/ny/index.html", "utf8");
const hints = JSON.parse(page.match(/<script id="landings"[^>]*>([^<]*)/)[1]);
const config = {
  name,
  main: "guard.mjs",
  workers_dev: true,
  preview_urls: false,
  compatibility_date: "2026-12-16",
  compatibility_flags: ["nodejs_compat"],
  assets: { directory: "./public", binding: "RAILMAP", run_worker_first: true }
};

async function viewer() {
  const copy = (file) => cp(dist + "/" + file, assets + "/" + file, { recursive: true });
  for (const entry of ["assets", "railmap.svg", "_headers"]) await copy(entry);
  for (const id of ["ny", "dc"]) {
    await copy("map/" + id);
    const revision = hints[id].revision;
    if (revision) await copy("atlas/" + revision);
    else
      await cp(dist + "/zones", assets + "/zones", {
        recursive: true,
        filter: (file) =>
          file.endsWith("/zones") ||
          file
            .split("/")
            .at(-1)
            .startsWith(id + "-")
      });
  }
}

async function storage() {
  // The four occupied cells that meet the desktop Grand Central camera at
  // level 11800. Keep the base first in the pack for an identical byte range.
  const directory = dist + "/atlas/" + hints.ny.revision + "/zones";
  const packed = [];
  const spans = {};
  let offset = 0;
  await mkdir(assets + "/sample");
  for (const part of ["base", 676, 677, 715, 716]) {
    const bytes = await readFile(directory + "/ny-geographic-11800-" + part + ".json");
    await writeFile(assets + "/sample/" + part + ".json", bytes);
    spans[part] = { offset, length: bytes.length };
    packed.push(bytes);
    offset += bytes.length;
  }
  await writeFile(stage + "/packed", Buffer.concat(packed));
  await writeFile(stage + "/ranges.mjs", "export default " + JSON.stringify(spans));
  await cp("tests/storage-worker.mjs", stage + "/storage-worker.mjs");
  config.main = "storage-worker.mjs";
  config.r2_buckets = [{ binding: "BENCH", bucket_name: name }];
}

if (!["storage", "viewer"].includes(mode)) throw Error("Use viewer or storage");
await mkdir(stage, { recursive: true });
if (!existsSync(stage + "/.local/checks/.env")) {
  execFileSync(process.execPath, [resolve("scripts/create-check-credential.mjs")], { cwd: stage });
}
await rm(assets, { recursive: true, force: true });
await mkdir(assets);
const guard = await readFile("scripts/check-worker.mjs", "utf8");
await writeFile(stage + "/guard.mjs", guard.replace("railmap-checks.chinay.workers.dev", host));
if (mode === "storage") await storage();
else await viewer();
await writeFile(stage + "/wrangler.json", JSON.stringify(config, null, 2));
