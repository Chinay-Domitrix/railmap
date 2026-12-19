// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export const stage = ".local/stream/stage";

/** Only dedicated benchmark Workers may use the temporary credential.
 * The existing checks password stays pinned to its production check host. */
export function previewHost(name) {
  if (!/^railmap-stream-bench-[a-z0-9-]+$/.test(name)) throw Error("Expected a railmap-stream-bench-* name");
  return name + ".chinay.workers.dev";
}

export function credentials(target) {
  const temporary = target === "stage";
  const host = temporary
    ? previewHost(JSON.parse(readFileSync(stage + "/wrangler.json", "utf8")).name)
    : "railmap-checks.chinay.workers.dev";
  const directory = temporary ? stage + "/.local/checks" : ".local/checks";
  const { RAILMAP_CHECK_PASSWORD: password } = parseEnv(readFileSync(directory + "/.env", "utf8"));
  if (!password) throw Error("Missing check credential");
  return { origin: "https://" + host, username: "railmap", password };
}
