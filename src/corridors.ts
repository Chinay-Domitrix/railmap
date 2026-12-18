// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Build SVG for ordered services. Work in three passes. Project and offset
 * every run, resolve joins after both ends exist, then paint whole corridors
 * in bridge order. The hit layer reuses exactly the visible lane geometry.
 */
import { Occupied } from "./layout-grid";
import { lineDimensions } from "./line-style";
import { Stroke } from "./stroke";
import { screen, simplify, type Path, type Camera, type XY, type ZoneData } from "./geo";
import type { Corridor } from "./rail-graph";
import { orderLines, continuation, type Band, type Port } from "./line-order";

const round = (n: number) => Math.round(n * 100) / 100;
const add = (p: XY, v: XY, k = 1): XY => [p[0] + v[0] * k, p[1] + v[1] * k];
const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
const dot = (a: XY, b: XY) => a[0] * b[0] + a[1] * b[1];
const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];
const mid = (p: XY, q: XY): XY => add(p, sub(q, p), 0.5);
const normal = ([x, y]: XY): XY => [-y, x];
const length = (a: XY) => Math.hypot(a[0], a[1]);
const unit = (a: XY): XY => [a[0] / (length(a) || 1), a[1] / (length(a) || 1)];

/**
 * One lane end in sheet pixels. Direction points into the run. Offset is
 * signed relative to that direction. Geographic lanes share the same trim
 * limit (room) and bundle width (span). A zero span uses the diagram's
 * exact tangent intersection instead.
 */
type Tip = {
  stop: boolean;
  anchor?: XY;
  port: Port;
  point: XY;
  dir: XY;
  room: number;
  band: Band;
  span: number;
  offset: number;
};
type Lane = { band: Band; path: Path; start: Tip; end: Tip; shift: number };

/** A centerline segment with stripe dimensions, kept for station placement after painting. */
type Span = { a: XY; b: XY; span: number; bands: Band[]; pitch: number };
const regionalNetwork = (network: string) => ["amtrak", "njt", "mnr", "lirr", "marc", "vre"].includes(network);
const zOrder = [
  "subway",
  "light",
  "air",
  "sir",
  "path",
  "metro",
  "baltimore",
  "marc",
  "vre",
  "mnr",
  "lirr",
  "njt",
  "amtrak"
];

// Intersect adjacent parallel offsets, limiting the miter on hairpins.
function offset(path: Path, shift: number) {
  const dirs = path.slice(1).map((p, i) => unit(sub(p, path[i])));
  return path.map((p, i) => {
    const a = dirs[i - 1] || dirs[0],
      b = dirs[i] || dirs.at(-1)!;
    const bisector = normal(unit(add(a, b)));
    const cap = Math.min(
      i ? length(sub(p, path[i - 1])) : Infinity,
      i + 1 < path.length ? length(sub(p, path[i + 1])) : Infinity
    );
    const extra = Math.min(
      1 / Math.max(0.53, cross(a, bisector)),
      Math.hypot(1, (cap * 0.37) / (Math.abs(shift) || 1))
    );
    return add(p, bisector, shift * extra);
  });
}

/**
 * Return the half of a cubic join on t's side, ordered from the shared
 * midpoint to the trimmed lane. Calling weld(u, t) supplies the other half
 * with the same midpoint and tangent. Four references to the same point
 * signal that paint() can omit the curve entirely.
 */
function weld(t: Tip, u: Tip | undefined, radius: number) {
  const { point: p, dir: v } = t;
  if (!u) return [p, p, p, p];
  const q = u.point,
    w = u.dir;
  const delta = sub(q, p);
  const det = cross(v, w);
  if (length(delta) < 0.01 && dot(v, w) < -0.999) return [p, p, p, p];
  let a = 0,
    b = 0;
  const cosine = dot(v, w);
  const span = Math.max(t.span, u.span);
  const lead = Math.min(Math.max(radius, span), t.room, u.room);
  if (span) {
    // Trim all stripes at the same cross-section. A parallel curve's
    // control arms shorten on the inside of a turn by offset * tan(turn/2).
    // Directions at the two ports face away from each other, so subtract
    // their signed offsets. Bound the correction on very short connectors.
    const turn = det / Math.max(0.5, 1 - cosine);
    a = b = Math.min(lead * 0.9, Math.max(-lead * 0.9, (t.offset - u.offset) * 0.5 * turn));
  } else if (Math.abs(det) > 0.38 && cosine < 0.5) {
    a = cross(delta, w) / det;
    b = cross(delta, v) / det;
    if (Math.max(Math.abs(a), Math.abs(b)) > lead * 1.2) a = b = 0;
  }
  const trimA = span ? Math.min(t.room, Math.max(radius, span)) : Math.min(t.room, Math.max(lead * 0.5, a + lead));
  const trimB = span ? Math.min(u.room, Math.max(radius, span)) : Math.min(u.room, Math.max(lead * 0.5, b + lead));
  const start = add(p, v, trimA),
    end = add(q, w, trimB);
  const control = add(start, v, -Math.max(0, trimA - a) * 0.62);
  const other = add(end, w, -Math.max(0, trimB - b) * 0.62);
  // De Casteljau subdivision at one half gives both controls for this
  // side without having to choose a preferred traversal direction.
  const first = mid(start, control),
    middle = mid(control, other),
    last = mid(other, end);
  const e = mid(first, middle);
  return [mid(e, mid(middle, last)), e, first, start];
}

/** A grouped stripe follows its own color through the bend when possible.
 * Otherwise use a middle lane to limit how far the outer lanes must move.
 * continuation guarantees at least one matching service on the next port. */
function neighbour(tip: Tip, tips: Map<Port, Tip[]>) {
  if (tip.stop) return;
  const next = continuation(tip.port, tip.band);
  if (!next) return;
  const matches = tips.get(next)!.filter((t) => t.band.ids.some((id) => tip.band.ids.includes(id)));
  const other = matches.find((t) => t.band.color === tip.band.color) ?? matches[Math.floor(matches.length / 2)];
  if (!other.stop) return other;
}

/**
 * Trace a single offset lane and register its visible width in the collision grids.
 * Resolve both ends before rounding interior bends so a fillet cannot extend
 * past the usable part of a segment. The end join is traced in reverse.
 */
function paint(lane: Lane, tips: Map<Port, Tip[]>, radius: number, indexes: Occupied[], width: number) {
  let merging = false;
  const join = (tip: Tip) => {
    const stem = neighbour(tip, tips);
    // On a regional overview a local interchange may have no symbol to
    // cover the offset lane ends. Bring those ends back to the platform
    // within the available tangent, leaving through lanes parallel.
    if (tip.anchor && !stem && tip.offset) {
      const end = add(tip.point, tip.dir, Math.min(radius, tip.room));
      return [tip.anchor, tip.anchor, tip.point, end];
    }
    const through = stem && neighbour(stem, tips);
    if (!stem || through === tip) return weld(tip, stem, radius);
    if (!through || neighbour(through, tips) !== stem) return weld(tip, undefined, radius);
    const parallel = through.port === tip.port;
    // At a Y, a third arm joins the same point and tangent as the two
    // halves of the through service. Its own offset endpoint can be well
    // outside the stroke, especially on a wide shared corridor.
    if (tip.span && !parallel) {
      // Meet the straight tangent before the bend. Joining halfway around
      // a wide curve would send the outer branch through its neighbours.
      const bend = Math.max(radius, stem.span, tip.span);
      const lead = Math.min(bend, tip.room);
      const reach = Math.min(bend, stem.room);
      const entry = add(stem.point, stem.dir, reach);
      const end = add(tip.point, tip.dir, lead);
      return [entry, add(entry, stem.dir, -reach * 0.63), add(end, tip.dir, -lead * 0.63), end];
    }
    const [point, control] = weld(stem, through, radius);
    if (length(sub(point, tip.point)) < 0.01) return weld(tip, undefined, radius);
    const tangent = control === point ? stem.dir : unit(sub(control, point));
    if (parallel) {
      // A family loses stripes here. Start the taper five pixels back for
      // each pixel of lateral displacement, measured from the actual weld.
      // The turn may have moved that weld well upstream of the graph node.
      // Limit the handles to one third of the remaining forward distance
      // so even a very short approach cannot curl back on itself.
      merging = true;
      const advance = dot(sub(point, tip.point), tip.dir);
      const taper = Math.abs(tip.offset - through.offset) * 5;
      const lead = Math.min(tip.room, Math.max(radius, advance + taper));
      const end = add(tip.point, tip.dir, lead);
      const arm = Math.max(0, lead - advance) / 3;
      return [point, add(point, tangent, -arm), add(end, tip.dir, -arm), end];
    }
    const lead = Math.min(radius, tip.room);
    const end = add(tip.point, tip.dir, lead);
    return [point, add(point, tangent, -lead * 0.4), add(end, tip.dir, -lead * 0.4), end];
  };
  const [p, c1, c2, start] = join(lane.start);
  const [q, c3, c4, end] = join(lane.end);
  const stroke = new Stroke(p, indexes, width / 2 + 1);
  if (p !== start) stroke.curve(c1, start, c2);
  for (let i = 1; i < lane.path.length - 1; i++) {
    const pt = lane.path[i];
    const a = sub(i === 1 ? start : lane.path[i - 1], pt),
      b = sub(i === lane.path.length - 2 ? end : lane.path[i + 1], pt);
    const v = unit(a),
      w = unit(b);
    const tan = Math.min(1.5, Math.abs(cross(v, w)) / Math.max(0.01, 1 - dot(v, w)));
    const trim = Math.max(
      0,
      Math.min(length(a) * 0.46, length(b) * 0.46, radius + Math.sign(cross(v, w)) * lane.shift * tan)
    );
    if (trim < 0.2) stroke.line(pt);
    else {
      stroke.line(add(pt, v, trim));
      stroke.curve(pt, add(pt, w, trim));
    }
  }
  stroke.line(end);
  if (q !== end) stroke.curve(c4, q, c3);
  return { d: stroke.path, merging };
}

/**
 * Compile the network at one sheet scale. Input points are in projection
 * units. All offsets, curve radii and returned collision grids use sheet pixels.
 *
 * tracks supplies visible ink and targets supplies the wider invisible click
 * paths. drawStations uses platform to locate serving stripes, occupied to
 * keep names off the rails and mainline to suppress false transfers below bridges.
 */
export function drawCorridors(edges: Corridor[], data: ZoneData, cam: Camera) {
  const schematic = !!data.schematic,
    scale = cam.scale,
    k = scale / 1000;
  const occupied = new Occupied();
  // The upper deck of a crossing hides unrelated local stops below it.
  const mainline = new Occupied();
  const targets: string[] = [],
    tracks: string[] = [];
  const spans: Span[] = [];
  const tips = new Map<Port, Tip[]>();
  // At a served interchange the platform itself joins the route ends.
  // Carry each stripe directly under it instead of weaving from its slot
  // on one side to a different slot on the far side.
  const stations = new Map(data.rail.stations.map((s) => [s.xy.map((x) => x.toFixed(6)).join(","), s]));

  const print = !!cam.printStation;
  // A print marker can move away from a shared anchor. Keep the real
  // stroked curves for each service so its symbol follows the correct line.
  const routeInk = new Map<string, Occupied>();
  const runs = orderLines(edges, data, scale, print);
  const widths = new Map(runs.map((run) => [run, lineDimensions(run.bands, scale, schematic, print)]));
  const bundles = runs.map((run) => {
    const { bands } = run,
      n = bands.length;
    const { pitch, bar, span } = widths.get(run)!;
    const raw = run.path.map((p) => screen(cam, p));
    const path = schematic ? raw : simplify(raw, Math.min(2.2, Math.max(0.65, span * 0.13)));
    // A short last survey segment can point across an entire bundle.
    // Use the widest neighbouring bundle to choose the tangent, even on
    // a single-stripe branch. Preserve turns with meaningful lateral travel.
    if (!schematic && path.length > 2) {
      for (let pass = 0; pass < 2; pass++) {
        const joinWidth = Math.max(...run.ends[pass].others.map((p) => widths.get(p.run)!.span));
        while (path.length > 2 && length(sub(path[1], path[0])) < Math.max(12, joinWidth * 2.1)) {
          const v = unit(sub(path[2], path[0]));
          if (Math.abs(cross(v, sub(path[1], path[0]))) > Math.max(4, joinWidth * 0.27)) break;
          path.splice(1, 1);
        }
        path.reverse();
      }
    }
    const radius = schematic ? Math.min(25, Math.max(4, 11 * k)) : Math.min(16, 3 + scale / 850);
    for (let i = 1; i < path.length; i++) spans.push({ a: path[i - 1], b: path[i], span, bands, pitch });
    const lanes: Lane[] = bands.map((band, i) => {
      const shift = (i - (n - 1) / 2) * pitch;
      const points = offset(path, shift);
      const tip = (port: Port) => {
        const point = points.at(port.start ? 0 : -1)!;
        const delta = sub(points.at(port.start ? 1 : -2)!, point);
        const at = run.path.at(port.start ? 0 : -1)!;
        const station = stations.get(at.map((x) => x.toFixed(6)).join(","));
        const stop =
          !!station &&
          station.routes.some((id) => band.ids.includes(id)) &&
          (station.routes.length >= 4 || port.others.length > 2);
        const room = schematic
          ? length(delta) * 0.43
          : length(sub(path.at(port.start ? 1 : -2)!, path.at(port.start ? 0 : -1)!)) * 0.46;
        const t = {
          stop,
          anchor: schematic && scale < 480 && station && !regionalNetwork(band.network) ? screen(cam, at) : undefined,
          port,
          point,
          dir: unit(delta),
          room,
          band,
          span: schematic ? 0 : span,
          offset: port.start ? shift : -shift
        };
        if (!tips.has(port)) tips.set(port, []);
        tips.get(port)!.push(t);
        return t;
      };
      return { band, path: points, shift, start: tip(run.ends[0]), end: tip(run.ends[1]) };
    });
    const layer = Math.max(...bands.map((b) => zOrder.indexOf(b.network)));
    // In the poster all local platforms are present, even where express
    // tracks cross above them. Put their serving lanes on the visible deck.
    return { lanes, bar, radius, span, layer: print ? -layer : layer, path };
  });
  // Paint a complete corridor as a layer. Keep the casing back from each
  // junction. This makes a transverse crossing read as a bridge, never a
  // transfer, and prevents the last painted color hiding its neighbour.
  bundles.sort((a, b) => a.layer - b.layer || a.span - b.span);
  for (const { lanes, bar, radius, span, path } of bundles) {
    const group: { ink: string; target: string }[] = [];
    const corridor =
      lanes.length > 1 ? ' data-corridor="' + lanes.flatMap((lane) => lane.band.ids).join(" ") + '"' : "";
    const len = path.slice(1).reduce((l, p, i) => l + length(sub(p, path[i])), 0);
    // Keep the white backing continuous through wide geographic forks
    // so a branch passing underneath cannot bleed through the lane gaps.
    // Elsewhere leave the tips clear where neighbouring runs meet.
    const inset = Math.ceil(1000 * Math.min(0.48, Math.max(3, Math.min(10, radius)) / len));
    const dash =
      !schematic && lanes.length > 1
        ? ""
        : ` pathLength="1000" stroke-dasharray="0 ${inset} ${1000 - 2 * inset} ${inset}"`;
    for (const lane of lanes) {
      const { network, color, ids } = lane.band;
      const regional = regionalNetwork(network);
      const indexes = regional ? [occupied, mainline] : [occupied];
      if (print) {
        const id = ids[0];
        if (!routeInk.has(id)) routeInk.set(id, new Occupied(0.75));
        indexes.push(routeInk.get(id)!);
      }
      const { d, merging } = paint(lane, tips, radius, indexes, bar);
      // Keep shared stripes and their white backing whenever any member
      // runs. The print master always includes all services.
      const membership = print ? "" : ` data-services="${ids.join(" ")}"`;
      const attrs = `data-net="${network}" d="${d}"`;
      if (len > Math.min(10, radius) * 2.2) {
        const casing = round(bar + (schematic ? 3.5 : 3));
        tracks.push(
          `<path ${attrs}${membership} stroke="white" stroke-linecap="butt" stroke-width="${casing}"${dash}/>`
        );
      }
      const service = print ? ` data-route="${ids[0]}"` : membership;
      const ink = `<path ${attrs}${service} stroke="${color}" stroke-width="${round(bar)}"/>`;
      const hitWidth = round(Math.max(7, bar + 3));
      const target = `<path ${attrs}${corridor} data-services="${ids.join(" ")}" data-route="${ids[0]}" stroke="transparent" stroke-width="${hitWidth}"/>`;
      // Keep the continuing stripe above the merging tips in both layers.
      // When hit areas overlap, the last painted path also wins the click.
      const pair = { ink, target };
      if (merging) group.unshift(pair);
      else group.push(pair);
    }
    for (const { ink, target } of group) {
      tracks.push(ink);
      targets.push(target);
    }
  }
  /**
   * Locate the outermost serving stripes near a station. Prefer a span
   * covering more of the station's services when distances are similar.
   * dx/dy move the marker off the centerline to the serving group's center.
   * wide covers that group, span covers all stripes and angle follows the
   * track in degrees. Without a match drawStations uses the station anchor.
   */
  function platform(x: number, y: number, services: string[]) {
    let best = Infinity;
    let match: { wide: number; angle: number; dx: number; dy: number; span: number; regional: boolean } | undefined;
    for (const { a, b, span, bands, pitch } of spans) {
      const v = sub(b, a),
        p: XY = [x, y],
        len = length(v);
      if (!len) continue;
      const t = Math.max(0, Math.min(1, dot(sub(p, a), v) / (len * len)));
      const center = add(a, v, t);
      const distance = length(sub(center, p));
      if (distance > (schematic ? 0.15 : Math.max(1.2, scale * 0.0012))) continue;
      const indices = bands.flatMap((band, i) => (band.ids.some((r) => services.includes(r)) ? [i] : []));
      if (!indices.length) continue;
      const low = indices[0],
        high = indices.at(-1)!;
      const score = distance - Math.min(12, indices.length) * 0.32;
      if (score >= best) continue;
      best = score;
      const n = normal(unit(v));
      const anchor = add(center, n, ((low + high - bands.length + 1) * pitch) / 2);
      match = {
        regional: bands.some((band) => regionalNetwork(band.network)),
        wide: span - pitch * (bands.length - 1 - high + low),
        angle: (Math.atan2(v[1], v[0]) * 180) / Math.PI,
        dx: anchor[0] - x,
        dy: anchor[1] - y,
        span
      };
    }
    return match;
  }
  return { targets, tracks, platform, occupied, mainline, routeInk };
}
