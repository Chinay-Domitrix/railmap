// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Summarize the raw measurements without dropping slow trials. Nearest-rank
 * p95 is the maximum for fewer than 20 runs. A Resource Timing entry with
 * zero transferSize is a local cache hit, despite its nonzero body sizes.
 */
import { readFile } from "node:fs/promises";

function stats(samples) {
  if (!samples.length) return;
  const ordered = samples.toSorted((a, b) => a - b);
  const at = (p) => ordered[Math.ceil(p * ordered.length) - 1];
  const middle = Math.floor(ordered.length / 2);
  const median = ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
  return { median, p95: at(0.95), max: at(1) };
}

function summarize(rows) {
  const metric = (fn) => stats(rows.map(fn));
  const total = (fn) => metric((row) => row.resources.reduce((sum, file) => sum + fn(file), 0));
  return {
    trials: rows.length,
    latency: metric((row) => row.ms),
    settle: metric((row) => row.settleMs),
    fcp: stats(rows.flatMap((row) => (row.fcp === undefined ? [] : [row.fcp]))),
    preview: stats(rows.flatMap((row) => (row.preview === undefined ? [] : [row.preview]))),
    previewCount: rows.filter((row) => row.preview !== undefined).length,
    frames: stats(rows.flatMap((row) => row.frames)),
    reads: metric((row) => row.resources.length),
    requests: total((file) => Number(file.wire > 0)),
    wire: total((file) => file.wire),
    encoded: total((file) => (file.wire > 300 ? file.encoded : 0)),
    decoded: total((file) => file.decoded),
    active: metric((row) => row.active),
    mounted: metric((row) => row.mounted),
    heap: metric((row) => row.heap),
    embedder: metric((row) => row.embedder)
  };
}

/** Compare only complete runs. An interrupted last repetition would otherwise
 * silently bias the tail statistics for the more expensive actions. */
function checkTrials(header, samples, path) {
  const actions = [
    "overview",
    "cold projection",
    "warm projection",
    "cold zone",
    "warm zone",
    "warm overview",
    "Grand Central",
    "unseen pan",
    "return pan",
    "zoom out",
    "zoom in",
    "station",
    "service",
    "Newark Penn",
    "Hicksville",
    "diagram"
  ];
  if (!header || !samples || samples.length !== header.count * actions.length) {
    throw Error("Incomplete benchmark in " + path);
  }
  for (const [i, row] of samples.entries()) {
    const repetition = Math.floor(i / actions.length) + 1;
    if (row.sample !== repetition || row.name !== actions[i % actions.length] || !Number.isFinite(row.ms)) {
      throw Error("Unexpected action in " + path + " at " + header.device + " trial " + repetition);
    }
  }
}

const results = {};
const paths = process.argv.slice(2);
const enforceCeiling = paths[0] === "--check-ceiling";
if (enforceCeiling) paths.shift();
if (!paths.length) throw Error("Expected a benchmark JSONL file");
for (const path of paths) {
  const rows = (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const runs = Object.groupBy(
    rows.filter((row) => row.name),
    (row) => row.device
  );
  const headers = rows.filter((row) => row.root);
  for (const header of headers) checkTrials(header, runs[header.device], path);
  if (!headers.length || Object.keys(runs).length !== headers.length) throw Error("Missing profile in " + path);
  for (const [profile, samples] of Object.entries(runs)) {
    const groups = Object.groupBy(samples, (row) => row.name);
    const data = Object.fromEntries(Object.entries(groups).map(([name, rows]) => [name, summarize(rows)]));
    const budgets = { "warm projection": 50, "warm zone": 50, "cold zone": 250, "cold projection": 250 };
    const misses = [];
    for (const [name, metrics] of Object.entries(data)) {
      for (const [field, limit] of [
        ["fcp", 100],
        ["latency", budgets[name]],
        ...(profile === "constrained"
          ? []
          : ["latency", "frames", "settle", "fcp", "preview"].map((field) => [field, 1000]))
      ]) {
        const worst = metrics[field]?.max;
        if (limit !== undefined && worst > limit) misses.push({ name, field, worst, limit, gap: worst - limit });
      }
    }
    // Comparisons include historical builds that may exceed the ceiling.
    // Check a candidate independently, while still emitting the full report.
    if (enforceCeiling && misses.some(({ limit }) => limit === 1000)) {
      console.error(path + " " + profile + " exceeded one second");
      process.exitCode = 1;
    }
    (results[path] ??= {})[profile] = { data, misses };
  }
}
console.log(JSON.stringify(results, null, 2));
