// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Workers Static Assets deploys a complete directory. A tab can still be
 * reading the preceding release when a new one becomes active. Keep its
 * immutable files alongside the new ones, without copying the older HTML.
 * The snapshot advances only after Wrangler confirms a successful deployment.
 */
import { existsSync } from "node:fs";
import { access, cp, rename, rm } from "node:fs/promises";

const current = ".local/releases/current";
const candidate = ".local/releases/candidate";
const discard = (directory) => rm(directory, { recursive: true, force: true });

if (process.argv[2] === "prepare") {
  await discard(candidate);
  for (const folder of ["assets", "atlas"]) {
    const path = "dist/" + folder;
    await cp(path, candidate + "/" + folder, { recursive: true });
    if (existsSync(current)) await cp(current + "/" + folder, path, { recursive: true, force: false });
  }
} else if (process.argv[2] === "published") {
  // A repeated acknowledgement must leave the last successful release intact.
  await access(candidate + "/atlas");
  await access(candidate + "/assets");
  await discard(current);
  await rename(candidate, current);
} else {
  throw Error("Expected prepare or published");
}
