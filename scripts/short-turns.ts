// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * A service can turn back before the end of the mapped alignment. Derive
 * smaller drawings from the original polylines, preserving shared geometry
 * and curved approaches. Only the build sees the complete trip footprints.
 */
import type { Path, Route, XY, ZoneData } from "../src/geo";
import type { Timetable } from "../src/timetable";

export type Calendar = Timetable & { runs: Timetable["routes"] };
const key = ([x, y]: XY) => x.toFixed(7) + "," + y.toFixed(7);
const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Schematic stations can lie inside a long straight rather than at a
 * vertex. Insert them in travel order before walking in from the ends. */
function anchors(path: Path, stops: Path) {
  const result = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const start = path[i - 1],
      end = path[i];
    const length = distance(start, end);
    const interior = stops.filter(
      (point) =>
        distance(start, point) > 1e-7 &&
        distance(end, point) > 1e-7 &&
        distance(start, point) + distance(point, end) - length < 1e-10
    );
    result.push(...interior.sort((a, b) => distance(start, a) - distance(start, b)), end);
  }
  return result;
}

/** Remove only leaf edges with no scheduled call. A junction can become
 * a leaf after pruning a branch, so repeat until no further cut is possible. */
function pruneEnds(lines: Path[], keep: Set<string>, degree: Map<string, number>) {
  let removed;
  do {
    removed = false;
    for (const path of lines) {
      for (let pass = 0; pass < 2; pass++) {
        while (path.length > 1) {
          const end = key(path.at(-1)!);
          if (keep.has(end) || degree.get(end)! > 1) break;
          path.pop();
          const next = key(path.at(-1)!);
          degree.set(next, degree.get(next)! - 1);
          removed = true;
        }
        path.reverse();
      }
    }
  } while (removed);
}

/** Trim only branches outside the active trip patterns. */
function trim(paths: Path[], stops: Path) {
  const keep = new Set(stops.map(key));
  const degree = new Map<string, number>();
  const lines = paths.map((path) => anchors(path, stops));
  for (const path of lines) {
    for (const [i, point] of path.entries()) {
      const id = key(point);
      const count = i === 0 || i === path.length - 1 ? 1 : 2;
      degree.set(id, (degree.get(id) ?? 0) + count);
    }
  }
  pruneEnds(lines, keep, degree);
  const remaining = lines.filter((path) => path.length > 1);
  // Do not publish a partial trace when an isolated branch would leave a
  // scheduled station without a line. Keep the full corridor in that case.
  const points = new Set(remaining.flat().map(key));
  return stops.every((stop) => points.has(key(stop))) ? remaining : paths;
}

/** Group equivalent hours before drawing. Through services retain their
 * declared continuation arrows, even if the last call fell in another hour. */
export function shortTurns(data: ZoneData, route: Route, calendar?: Calendar) {
  const runs = calendar?.runs[route.id];
  const variants: { route: Route; slots: number[] }[] = [];
  if (!runs || route.continuations) return variants;
  const patterns = new Map<string, number[]>();
  for (let slot = 0; slot < 168; slot++) {
    const ids = Object.keys(runs).filter(
      (i) => calendar!.profiles[runs[+i]][Math.floor(slot / 24)] & (1 << (slot % 24))
    );
    const code = ids.join(",");
    if (!patterns.has(code)) patterns.set(code, []);
    patterns.get(code)!.push(slot);
  }
  for (const [code, slots] of patterns) {
    const ids = new Set(code.split(",").map(Number));
    if (ids.size < 2 || ids.size === Object.keys(runs).length) continue;
    const paths = trim(
      route.paths,
      Array.from(ids, (i) => data.rail.stations[i].xy)
    );
    if (paths === route.paths) continue;
    const stopSequences = route.stopSequences
      .map((stops) => stops.filter((i) => ids.has(i)))
      .filter((stops) => stops.length);
    variants.push({ route: { ...route, paths, stopSequences, id: route.id + "-run-" + slots[0] }, slots });
  }
  return variants;
}
