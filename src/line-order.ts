// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Convert each edge to a run of colored bands. An end of a run is a port.
 * Its direction points into the run, so comparisons at opposite ends use
 * opposite signs. Keep service identity separate from display color because
 * two routes of the same color can cross or depart in different directions.
 */
import { displayBands } from "./line-style";
import type { Corridor } from "./rail-graph";
import type { XY, ZoneData } from "./geo";

/** One painted stripe at the current scale. A click must still offer every ID in the stripe. */
export type Band = { network: string; color: string; ids: string[] };

/** A corridor with its scale-dependent stripes ordered across the path from start to end. */
export type Run = Corridor & { bands: Band[]; ends: [Port, Port] };

/**
 * One end of a run. dir points into it. All ports at this vertex share others, including this port.
 */
export type Port = { run: Run; start: boolean; dir: XY; others: Port[]; hub: boolean };
const keyOf = (p: XY) => p.map((x) => x.toFixed(8)).join(",");
const atPlatform = (p: Port) => p.hub && p.others.length > 2;
const shared = (a: Band, b: Band) => a.ids.some((id) => b.ids.includes(id));
// The arriving direction is -from.dir. A straight continuation turns zero
// radians even when the source paths were authored in opposite directions.
const turn = (from: Port, to: Port) => {
  const [x, y] = from.dir,
    [u, v] = to.dir;
  return Math.atan2(y * u - x * v, -x * u - y * v);
};

/**
 * Find the straightest exit carrying any of this band's service IDs.
 * Equal paint alone cannot establish a connection. A terminal has no exit.
 */
export function continuation(p: Port, band: Band) {
  let best: Port | undefined;
  for (const q of p.others) {
    if (q === p || !q.run.bands.some((b) => shared(band, b))) continue;
    if (!best || Math.abs(turn(p, q)) < Math.abs(turn(p, best))) best = q;
  }
  return best;
}

/**
 * Follow a pair to its first split, skipping bends and membership changes.
 * Return the signed difference in exit angles in the local travel direction.
 * A loop, a shared stripe or a terminal gives no further ordering evidence.
 */
function divergence(p: Port, a: Band, b: Band) {
  const visited = new Set<Run>();
  while (!visited.has(p.run)) {
    visited.add(p.run);
    const u = continuation(p, a),
      v = continuation(p, b);
    if (!u || !v) break;
    // A service that follows both arms belongs between the two groups.
    // Ignore branches that would require reversing along the incoming side.
    if (p.others.length >= 3) {
      const heading = (band: Band, through: Port) => {
        const angles = p.others
          .filter((q) => q !== p && q.run.bands.some((c) => shared(band, c)))
          .map((q) => turn(p, q))
          .filter((angle) => Math.abs(angle) <= Math.PI / 2 + 1e-6);
        return angles.length > 1 ? angles.reduce((x, y) => x + y, 0) / angles.length : turn(p, through);
      };
      const delta = heading(a, u) - heading(b, v);
      if (Math.abs(delta) > 1e-6) return delta;
    }
    if (u !== v) return turn(p, u) - turn(p, v);
    const nextA = u.run.bands.find((x) => shared(x, a))!;
    const nextB = u.run.bands.find((x) => shared(x, b))!;
    if (nextA === nextB) break;
    a = nextA;
    b = nextB;
    p = u.run.ends[u.start ? 1 : 0];
  }
  return 0;
}

/**
 * Return corridors in input order, with a separate cross-track order for each.
 * A positive vote for (a, b) means a should follow b. The two ends face
 * opposite ways, so negate the start vote before combining constraints.
 * A previously ordered through pair gets weight 10, greater than any turn
 * difference in radians. This keeps its order stable across a minor junction.
 */
export function orderLines(edges: Corridor[], data: ZoneData, scale: number, print = false) {
  const nodes = new Map<string, Port[]>();
  const hubs = new Set(data.rail.stations.filter((s) => s.routes.length >= 4).map((s) => keyOf(s.xy)));
  const runs = edges.map((edge) => {
    const run: Run = {
      ...edge,
      bands: displayBands(edge.services, data, scale, print),
      get ends() {
        return ports;
      }
    };
    function makePort(start: boolean) {
      const p = edge.path.at(start ? 0 : -1)!,
        q = edge.path.at(start ? 1 : -2)!;
      const key = keyOf(p);
      if (!nodes.has(key)) nodes.set(key, []);
      const others = nodes.get(key)!;
      const port: Port = { run, start, dir: [q[0] - p[0], q[1] - p[1]], others, hub: hubs.has(key) };
      others.push(port);
      return port;
    }
    const ports: [Port, Port] = [makePort(true), makePort(false)];
    return run;
  });
  // Solve the widest spines first. Carry their order to adjacent runs,
  // even when a branch has no fork of its own (parallel terminal services).
  const ordered = new Set<Run>();
  for (const run of [...runs].sort((a, b) => b.bands.length - a.bands.length)) {
    const votes = new Map<Band, Map<Band, number>>();
    for (const a of run.bands) votes.set(a, new Map());
    for (const [i, a] of run.bands.entries())
      for (const b of run.bands.slice(i + 1)) {
        const startVote = -divergence(run.ends[0], a, b);
        const endVote = divergence(run.ends[1], a, b);
        // Give an uncovered fork precedence over a split hidden by a
        // platform on the opposite side.
        const weight = (value: number, port: Port) => Math.abs(value) * (atPlatform(port) ? 0.05 : 1);
        let preference = weight(startVote, run.ends[0]) > weight(endVote, run.ends[1]) ? startVote : endVote;
        for (const p of run.ends) {
          // At a branching hub the marker covers the join. Let the next
          // fork determine the order on its side of the platform.
          if (atPlatform(p)) continue;
          const q = continuation(p, a);
          if (!q || !ordered.has(q.run) || q !== continuation(p, b)) continue;
          const j = q.run.bands.findIndex((x) => shared(x, a)),
            k = q.run.bands.findIndex((x) => shared(x, b));
          if (j !== k) preference += 10 * Math.sign(j - k) * (p.start === q.start ? -1 : 1);
        }
        votes.get(a)!.set(b, preference);
        votes.get(b)!.set(a, -preference);
      }
    // Insert each line at the least-cost position. An ambiguous fork can
    // have conflicting constraints, so avoid a non-transitive comparator.
    const stack: Band[] = [];
    for (const band of run.bands) {
      let best = Infinity,
        slot = 0;
      for (let j = 0; j <= stack.length; j++) {
        let cost = 0;
        for (const [k, other] of stack.entries())
          cost += Math.max(0, votes.get(band)!.get(other)! * (k < j ? -1 : 1));
        if (cost <= best) {
          best = cost;
          slot = j;
        }
      }
      stack.splice(slot, 0, band);
    }
    run.bands = stack;
    ordered.add(run);
  }
  return runs;
}
