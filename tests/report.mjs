// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Merge repeated executions before mapping V8 ranges back to TypeScript.
 * A branch skipped in one browser test may be covered in another. A shared
 * module may also run in both the server and browser bundles.
 */
import { mergeProcessCovs } from "@bcoe/v8-coverage";
import { readdir, readFile } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { convert } from "ast-v8-to-istanbul";
import { parseAstAsync } from "vite";
import { createCoverageMap } from "@vitest/istanbul-lib-coverage";
import { create, createContext } from "@vitest/istanbul-lib-report";

const local = (file) => relative(process.cwd(), file);
const source = (file) => /^(src|scripts)\/.*\.(mjs|tsx?)$|^(vite|playwright)\.config\.ts$/.test(local(file));
const executions = [];
for (const file of await readdir("coverage/raw")) {
  if (!file.endsWith(".json")) continue;
  const { result } = JSON.parse(await readFile("coverage/raw/" + file, "utf8"));
  const scripts = result.filter(({ url }) => {
    if (!url.startsWith("file:")) return false;
    const path = fileURLToPath(url);
    return source(path) || /^(dist\/assets|\.generated)\/.*\.js$/.test(local(path));
  });
  if (scripts.length) executions.push({ result: scripts });
}

const totals = createCoverageMap({});
for (const script of mergeProcessCovs(executions).result) {
  const file = fileURLToPath(script.url);
  const contents = await readFile(file, "utf8");
  // Match Node's native type stripping without shifting V8's character offsets.
  const code = file.endsWith(".ts") ? stripTypeScriptTypes(contents) : contents;
  const sourceMap = file.endsWith(".js") ? JSON.parse(await readFile(file + ".map", "utf8")) : undefined;
  const mapped = await convert({ ast: parseAstAsync(code), code, sourceMap, coverage: script, wrapperLength: 0 });
  for (const [path, data] of Object.entries(mapped)) {
    if (source(path)) totals.addFileCoverage(data);
  }
}

// Fail the reporting step if a build change silently breaks either source map.
for (const entry of ["src/main.ts", "scripts/generate.tsx", "scripts/build.mjs"]) {
  if (!totals.files().some((path) => local(path) === entry)) throw new Error("Missing coverage for " + entry);
}
const context = createContext({ dir: "coverage", coverageMap: totals });
for (const format of ["lcovonly", "text", "json-summary"]) create(format).execute(context);
