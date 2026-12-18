// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Both projections produce the same build-time graph. Each edge describes
 * one continuous centerline with unchanged service membership. Schematic
 * segments share exact axes. Geographic traces require a sustained match
 * before reusing another service's vertices. Work on copies in both cases.
 */
import { simplify, type Path, type Rail, type XY } from "./geo";
import type { Art } from "./diagram";

/** A world-space polyline with the same service IDs along its entire length. */
export type Corridor = { path: Path; services: string[] };
type Link = { a: XY; b: XY; services: string[] };
const key = ([x, y]: XY) => x.toFixed(8) + "," + y.toFixed(8);
// Keys are identifiers. Keep code-unit ordering independent of the build locale.
const compareKeys = (a: string, b: string) => (a < b ? -1 : Number(a > b));
const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Join links through a vertex only when exactly two links meet and their
 * service sets agree. Walk out from both ends of each seed, marking links
 * as consumed so a loop terminates. Simplification then preserves junctions.
 *
 * Sorts the temporary service lists in place. Tolerance is in world units.
 */
function compact(links: Link[], tolerance: number): Corridor[] {
  const nodes = new Map<string, Link[]>();
  for (const link of links) {
    link.services.sort(compareKeys);
    for (const p of [link.a, link.b]) {
      const id = key(p);
      if (!nodes.has(id)) nodes.set(id, []);
      nodes.get(id)!.push(link);
    }
  }
  const seen = new Set<Link>(),
    result: Corridor[] = [];
  for (const edge of links) {
    if (seen.has(edge)) continue;
    seen.add(edge);
    const path = [edge.a, edge.b];
    for (let pass = 0; pass < 2; pass++) {
      while (true) {
        const at = key(path.at(-1)!),
          here = nodes.get(at)!;
        if (here.length !== 2) break;
        const other = here.find((e) => !seen.has(e));
        if (!other || other.services.join(" ") !== edge.services.join(" ")) break;
        seen.add(other);
        path.push(key(other.a) === at ? other.b : other.a);
      }
      path.reverse();
    }
    const line = simplify(path, tolerance);
    if (line.length > 2 || distance(line[0], line[1]) > 1e-9) result.push({ path: line, services: edge.services });
  }
  return result;
}

/**
 * Split overlapping schematic segments into intervals of constant service.
 * For example, A running from 0 to 10 and B from 8 back to 3 yields A on
 * [0,3], A+B on [3,8] and A on [8,10]. Group by axis before cutting so a
 * crossing does not create a transfer. Input is in diagram units. Returned
 * points use the same 1:1000 transform as Diagram's station anchors.
 */
export function corridors(art: Art): Corridor[] {
  type Part = { from: number; to: number; services: string[] };
  const axes = new Map<string, { parts: Part[]; position: (s: number) => XY }>();
  for (const { path, routes } of art.segments) {
    for (let i = 1; i < path.length; i++) {
      const [x, y] = path[i - 1],
        [u, v] = path[i];
      if (x === u && y === v) continue;
      const vertical = x === u;
      const slope = vertical ? 0 : Math.sign((v - y) / (u - x));
      if (!vertical && Math.abs(v - y - slope * (u - x)) > 0.01) throw Error("Invalid schematic angle");
      const intercept = vertical ? x : y - slope * x;
      const id = (vertical ? "v" : slope) + "/" + intercept.toFixed(2);
      if (!axes.has(id))
        axes.set(id, {
          parts: [],
          position: (s) => (vertical ? [intercept / 1000, s / 1000] : [s / 1000, (s * slope + intercept) / 1000])
        });
      const a = vertical ? y : x,
        b = vertical ? v : u;
      axes.get(id)!.parts.push({ from: Math.min(a, b), to: Math.max(a, b), services: routes });
    }
  }
  const links: Link[] = [];
  for (const { parts, position } of axes.values()) {
    const cuts = [...new Set(parts.flatMap((p) => [p.from, p.to]))].sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1],
        b = cuts[i];
      const services = [...new Set(parts.filter((p) => p.from <= a && p.to >= b).flatMap((p) => p.services))];
      if (services.length) links.push({ a: position(a), b: position(b), services });
    }
  }
  return compact(links, 1e-9);
}

// Projected degrees. At NYC a step is roughly 38 metres. Subdivide for
// matching only. The output keeps the bends of the original GTFS reference.
const step = 0.00045;

/** Subdivide long gaps to bound the distance between comparisons. Retain original vertices. */
function sample(path: Path) {
  const pts: Path = [path[0]];
  for (let j = 1; j < path.length; j++) {
    const a = path[j - 1],
      b = path[j],
      n = Math.ceil(distance(a, b) / step);
    for (let i = 1; i <= n; i++) pts.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
  }
  return pts;
}
type Reference = { path: Path; network: string };
type Sample = { ref: Reference; i: number };

/**
 * Inclusive sample indices on a candidate and its reference. start ≤ end,
 * while from can exceed to when the feeds trace opposite directions.
 * Accumulated distance breaks ties between matches of the same extent.
 */
type Match = { start: number; end: number; from: number; to: number; ref: Reference; error: number };
// Projected world units. The search cell must exceed the largest match
// tolerance, so looking at the eight neighboring cells is sufficient.
const cell = 0.0017;
const localNetworks = new Set(["subway", "light", "air", "sir"]);

/** Maximum separation in projected degrees, chosen for the more constrained of the two traces. */
function matchTolerance(network: string, other: string) {
  // Parallel subway lines can be a block apart. Intercity and commuter
  // feeds often trace opposite sides of the same rail right of way.
  if (localNetworks.has(network) || localNetworks.has(other)) return 0.00044;
  // PATH's terminal approach and NJ Transit's tracks at Hoboken run
  // within one bundle width of each other at the closest geographic zoom.
  // Keep the cross-operator heading and minimum-length checks below.
  if ((network === "path" && other === "njt") || (network === "njt" && other === "path")) return 0.00135;
  if (network === "amtrak" || other === "amtrak") return 0.00165;
  return network === other ? 0.00092 : 0.00072;
}
const bucket = (x: number, y: number) => x * 1000000 + y;

/**
 * Collect candidate intervals against each existing reference independently.
 * One incoming trace can share different stretches with different trunks.
 * The spatial grid contains only earlier traces, so a line cannot match itself.
 */
function findMatches(path: Path, network: string, grid: Map<number, Sample[]>) {
  const runs: Match[] = [];
  const current = new Map<Reference, Match>();
  for (let j = 0; j < path.length; j++) {
    const pt = path[j],
      gx = Math.floor(pt[0] / cell),
      gy = Math.floor(pt[1] / cell);
    const closest = new Map<Reference, { i: number; d: number }>();
    for (let x = gx - 1; x <= gx + 1; x++)
      for (let y = gy - 1; y <= gy + 1; y++) {
        for (const { ref, i } of grid.get(bucket(x, y)) || []) {
          const d = distance(ref.path[i], pt);
          if (d < matchTolerance(network, ref.network) && d < (closest.get(ref)?.d ?? Infinity))
            closest.set(ref, { i, d });
        }
      }
    for (const [ref, { i, d }] of closest) {
      const m = current.get(ref);
      // Allow one missing sample and a small change in sampling density.
      // The final product rejects a step back along the reference.
      if (m && j - m.end <= 2 && Math.abs(m.to - i) <= j - m.end + 3 && (i - m.to) * (m.to - m.from) >= 0) {
        m.end = j;
        m.to = i;
        m.error += d;
      } else {
        const next = { start: j, end: j, from: i, to: i, ref, error: d };
        current.set(ref, next);
        runs.push(next);
      }
    }
  }

  return runs;
}

/**
 * Reject short crossings before copying any geometry. Both traces must
 * cover a similar distance and point in the same direction once oriented.
 */
function sharesAlignment(path: Path, network: string, m: Match) {
  const candidateSteps = m.end - m.start;
  const referenceSteps = Math.abs(m.to - m.from);
  const shorter = Math.min(candidateSteps, referenceSteps);
  const longer = Math.max(candidateSteps, referenceSteps);
  const minimumSteps = network === m.ref.network ? 4 : 10;
  if (shorter < minimumSteps || shorter < longer * 0.62) return false;
  const p = path[m.start],
    q = path[m.end],
    u = m.ref.path[m.from],
    v = m.ref.path[m.to];
  const dot = (q[0] - p[0]) * (v[0] - u[0]) + (q[1] - p[1]) * (v[1] - u[1]);
  // cos(20°) ≈ 0.94. Use the whole run to smooth out survey noise.
  return dot > 0.94 * distance(p, q) * distance(u, v);
}

/**
 * Replace accepted intervals while retaining unmatched branches.
 * At equal start positions, consume the longest run first and use total
 * separation as the tie-breaker. cursor is the next unread input point.
 */
function followReferences(path: Path, matches: Match[]): Path {
  const matched: Path = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.end < cursor + 2) continue;
    const { start, end, from, to, ref } = m;
    const sign = Math.sign(to - from);
    let first = from;
    if (start < cursor) {
      // Two matches can meet at a change in membership. Reuse the common
      // vertex of the two reference runs rather than crossing it twice.
      let best = Infinity;
      for (let i = from; i !== to; i += sign) {
        const d = distance(ref.path[i], matched.at(-1)!);
        if (d < best) {
          best = d;
          first = i;
        }
      }
    } else matched.push(...path.slice(cursor, start));
    for (let i = first; i !== to + sign; i += sign) matched.push(ref.path[i]);
    cursor = end + 1;
  }
  matched.push(...path.slice(cursor));
  return matched.filter((p, i) => !i || distance(p, matched[i - 1]) > 1e-8);
}

/**
 * Snap only this service's own hubs. Apply this step after indexing the
 * reference geometry so a neighboring express cannot inherit a local stop.
 */
function snapTerminals(points: Path, hubs: XY[], network: string): Path {
  const local = localNetworks.has(network);
  const radius = local ? 0.00058 : 0.002;
  // Terminal complexes can span several blocks (e.g. Grand Central
  // Madison). Only extend the radius for a train that ends at the hub.
  const linked = points.map((p) => hubs.find((s) => distance(s, p) < radius) ?? p);
  if (!local && linked.length > 1) {
    for (const end of [0, linked.length - 1]) {
      const hub = hubs.find((s) => distance(s, linked[end]) < 0.00345);
      if (hub) linked[end] = hub;
    }
  }
  return linked;
}

/**
 * Separate feeds can leave two traces between the same pair of junctions,
 * even after sampling. Compare the whole bend in both directions. Matching
 * endpoints alone would also combine distinct branches around a loop.
 */
function follows(path: Path, guide: Path) {
  return path.every(([x, y]) =>
    guide.some(([u, v], i) => {
      if (!i) return false;
      const [a, b] = guide[i - 1];
      const dx = u - a,
        dy = v - b;
      const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - a - t * dx, y - b - t * dy) < step;
    })
  );
}

/** Endpoints are unordered. A loop must have both ends at the same junction. */
function endpoints(edge: Corridor) {
  return [key(edge.path[0]), key(edge.path.at(-1)!)].sort(compareKeys);
}

/**
 * Two surveyed fork positions can leave a triangular shortcut. Only remove
 * the longest side, and only if both shorter sides carry all of its services
 * and the corner is within one sample of an endpoint. The shorter sides
 * provide a connected alternative even when the input has nested triangles.
 */
function redundantShortcut(edge: Corridor, nodes: Map<string, Corridor[]>) {
  const [a, b] = edge.path;
  const chord = distance(a, b);
  if (edge.path.length !== 2 || chord <= step) return false;
  function carries(other: Corridor) {
    return other !== edge && other.path.length === 2 && edge.services.every((s) => other.services.includes(s));
  }
  function viaCorner(start: XY, end: XY) {
    return nodes.get(key(start))!.some((first) => {
      if (!carries(first)) return false;
      const corner = first.path.find((p) => key(p) !== key(start))!;
      return (
        distance(corner, start) <= step &&
        distance(corner, end) < chord &&
        nodes.get(key(end))!.some((last) => carries(last) && endpoints(last).includes(key(corner)))
      );
    });
  }
  return viaCorner(a, b) || viaCorner(b, a);
}

const surveyTolerance = 0.00004;

/**
 * Consolidate near-identical traces between matched junctions before
 * assigning stripes. Recompact after removing redundant links so that a
 * former fork becomes an interior bend on one continuous centerline.
 */
function sharedSpines(edges: Corridor[]) {
  const nodes = new Map<string, Corridor[]>();
  const spines: Corridor[] = [];
  for (const edge of edges) {
    const [a, b] = endpoints(edge);
    const trunk = nodes.get(a)?.find((other) => {
      const [start, end] = endpoints(other);
      return start === a && end === b && follows(edge.path, other.path) && follows(other.path, edge.path);
    });
    if (trunk) {
      trunk.services = [...new Set([...trunk.services, ...edge.services])];
      continue;
    }
    spines.push(edge);
    for (const vertex of [a, b]) {
      if (!nodes.has(vertex)) nodes.set(vertex, []);
      nodes.get(vertex)!.push(edge);
    }
  }

  const links: Link[] = [];
  for (const edge of spines) {
    if (redundantShortcut(edge, nodes)) continue;
    for (let i = 1; i < edge.path.length; i++) {
      links.push({ a: edge.path[i - 1], b: edge.path[i], services: edge.services });
    }
  }
  return compact(links, surveyTolerance);
}

/**
 * A through service can reverse at a terminal, as PATH does at Hoboken.
 * Match the two legs separately. Otherwise a later trace may jump between
 * the inbound and outbound samples and leave a spurious triangle at the fork.
 * Split only at a served hub with a reversal of at least 160 degrees.
 */
function terminalLegs(path: Path, hubs: XY[]): Path[] {
  const legs: Path[] = [];
  let start = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const a = path[i - 1],
      b = path[i],
      c = path[i + 1];
    if (!hubs.some((hub) => distance(hub, b) < 1e-8)) continue;
    const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
    if (dot < -0.94 * distance(a, b) * distance(b, c)) {
      legs.push(path.slice(start, i + 1));
      start = i;
    }
  }
  legs.push(path.slice(start));
  return legs;
}

/**
 * Build a shared geographic centerline from already projected feed shapes.
 * Process long traces first so a short local branch can reuse a continuous
 * trunk. Each accepted trace becomes a reference for the following ones.
 *
 * Match in either direction, then copy the entire reference interval. This
 * makes both routes use identical vertices through a curve. Independent
 * nearest-point choices can jump tracks or create gaps at a junction.
 * Snapping is confined to this graph. Selecting a service draws its own path.
 */
export function geographicCorridors(rail: Rail): Corridor[] {
  const grid = new Map<number, Sample[]>(),
    links = new Map<string, Link>();
  // Feeds locate their terminal platforms independently. Collapse the
  // platform tails at a common hub only for services recorded at that hub.
  // A passing line with no stop there must not acquire a connection.
  const terminals = new Map<string, XY[]>();
  for (const station of rail.stations) {
    if (station.routes.length < 2) continue;
    const ends = rail.routes.some(
      (r) =>
        station.routes.includes(r.id) &&
        r.paths.some((p) => distance(p[0], station.xy) < 0.002 || distance(p.at(-1)!, station.xy) < 0.002)
    );
    if (!ends) continue;
    for (const id of station.routes) {
      if (!terminals.has(id)) terminals.set(id, []);
      terminals.get(id)!.push(station.xy);
    }
  }
  const lines = rail.routes.flatMap((r) =>
    r.paths
      .flatMap((path) => terminalLegs(path, terminals.get(r.id) ?? []))
      .map((path) => ({ network: r.network, id: r.id, path: sample(path) }))
  );
  lines.sort((a, b) => b.path.length - a.path.length || a.id.localeCompare(b.id));
  for (const { network, id, path } of lines) {
    const matches = findMatches(path, network, grid)
      .filter((match) => sharesAlignment(path, network, match))
      .sort((a, b) => a.start - b.start || b.end - a.end || a.error - b.error);
    const points = followReferences(path, matches);
    const ref = { network, path: points };
    for (let i = 0; i < points.length; i++) {
      const p = points[i],
        cellId = bucket(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
      if (!grid.has(cellId)) grid.set(cellId, []);
      grid.get(cellId)!.push({ ref, i });
    }
    const linked = snapTerminals(points, terminals.get(id) ?? [], network);
    for (let i = 1; i < linked.length; i++) {
      const a = linked[i - 1],
        b = linked[i];
      if (a === b || distance(a, b) < 1e-8) continue;
      const k = [key(a), key(b)].sort(compareKeys).join("/");
      if (!links.has(k)) links.set(k, { a, b, services: [] });
      const services = links.get(k)!.services;
      if (!services.includes(id)) services.push(id);
    }
  }
  return sharedSpines(compact([...links.values()], surveyTolerance));
}
