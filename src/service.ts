// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Compile the foreground for a single selected service. Network hit targets
 * represent offset stripes and can change lanes at a junction. They are never
 * the geometry for a journey. Use the service's own centerline and give its
 * stations a fresh label layout, independent of the rest of the network.
 */
import { bounds, screen, type Insets, type Camera, type Path, type Route, type XY, type ZoneData } from "./geo";
import { LabelLayout, type LabelRequest, type TextWidth } from "./labels";
import { Occupied, rectangle } from "./layout-grid";
import { Stroke } from "./stroke";

const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Build one segment of a selected service in sheet pixels. Only round
 * schematic bends. A cut must stop before the nearest platform or the
 * resulting curve can leave its own station marker behind. Stroke records
 * the painted path for subsequent label collision checks.
 */
function trace(path: Path, occupied: Occupied, platforms: Path, schematic: boolean) {
  const stroke = new Stroke(path[0], [occupied], 2.75);
  for (let i = 1; i < path.length - 1; i++) {
    const bend = path[i];
    // Geographic traces already describe the turn. Rounding at a platform
    // would cut across the inside of the curve and detach its marker.
    const cut = schematic
      ? Math.min(
          14,
          distance(path[i - 1], bend) * 0.42,
          distance(path[i + 1], bend) * 0.42,
          ...platforms.map((p) => distance(bend, p))
        )
      : 0;
    if (cut < 1) {
      stroke.line(bend);
      continue;
    }
    function trim(p: XY): XY {
      const t = cut / distance(p, bend);
      return [bend[0] + t * (p[0] - bend[0]), bend[1] + t * (p[1] - bend[1])];
    }
    stroke.line(trim(path[i - 1]));
    stroke.curve(bend, trim(path[i + 1]));
  }
  stroke.line(path.at(-1)!);
  return stroke.path;
}

/**
 * Junctions appear at the start or end of branch lists as well as in
 * the middle of the trunk. Only the outside ends get terminal rings.
 */
export function terminalIds(sequences: number[][]) {
  const terminals = new Set(sequences.flatMap((s) => [s[0], s.at(-1)!]));
  for (const section of sequences) {
    for (const id of section.slice(1, -1)) terminals.delete(id);
    // A circulator has no terminus. An out-and-back trip around a loop
    // can still have a physical end, such as the Jamaica AirTrain station.
    if (section[0] === section.at(-1) && section[1] !== section.at(-2)) terminals.delete(section[0]);
  }
  return terminals;
}

/**
 * Compile one route at one native scale. Route paths supply geometry,
 * stopSequences supplies marker membership, and continuation marks a through
 * train leaving the zone. A terminal always gets first claim on space.
 *
 * Return the SVG fragment for the service sprite and four pixel distances
 * for fitService. The browser needs no route geometry or text measurements.
 */
export function drawService(data: ZoneData, route: Route, camera: Camera, measure: TextWidth) {
  const color = route.color || data.networks.get(route.network)!.color;
  const { width, height, scale } = camera;
  const tracks = new Occupied();
  const terminals = terminalIds(route.stopSequences);
  let arrow = "";
  if (route.continuation) {
    terminals.delete(route.continuation.stop);
    const boundary = data.rail.stations[route.continuation.boundary].xy;
    // Find the outward tangent even when the feed stored the path in reverse.
    // Pair each endpoint with its nearest interior vertex. Whichever end
    // is closest to the declared boundary supplies the outgoing tangent.
    const ends = route.paths.flatMap((p) => [
      [p[0], p[1]],
      [p.at(-1)!, p.at(-2)!]
    ]);
    const [end, prev] = ends.sort(([a], [b]) => distance(a, boundary) - distance(b, boundary))[0];
    const [x, y] = screen(camera, end);
    const angle = (Math.atan2(end[1] - prev[1], end[0] - prev[0]) * 180) / Math.PI;
    arrow = `<path d="M-7 -7L0 0L-7 7" stroke="${color}" stroke-width="5" transform="translate(${x} ${y}) rotate(${angle})"/>`;
  }
  // A junction appears in more than one branch list. Draw it once.
  const ids = [...new Set(route.stopSequences.flat())];
  const stops = ids
    .map((id) => {
      const station = data.rail.stations[id];
      const point = screen(camera, station.xy);
      return { id, point, name: station.name, terminal: terminals.has(id) };
    })
    .sort((a, b) => Number(b.terminal) - Number(a.terminal));
  const platforms = stops.map((s) => s.point);
  const path = route.paths
    .map((points) =>
      trace(
        points.map((p) => screen(camera, p)),
        tracks,
        platforms,
        !!data.schematic
      )
    )
    .join("");
  const markers: string[] = [];
  const pending = [];
  const circles: { point: XY; radius: number }[] = [];
  const factor = Math.max(0.55, Math.min(1, Math.sqrt(scale / (data.schematic ? 1800 : 3600))));
  for (const { id, point, name, terminal } of stops) {
    const [x, y] = point.map(round);
    const radius = round(terminal ? 5.8 : 3.6 * factor);

    // Circular clearance matters on a diagonal. Two corner-touching
    // rectangles can hide a perfectly legible stop next to the terminus.
    if (!terminal && circles.some((c) => distance(point, c.point) < c.radius + radius + 1.8)) continue;
    circles.push({ point, radius });

    const attributes = `data-st="${id}" data-net="${route.network}"`;
    const ring = terminal ? `<circle r="7" fill="white" stroke="white" stroke-width="2"/>` : "";
    markers.push(
      `<g ${attributes} transform="translate(${x} ${y})">${ring}<circle r="${radius}" fill="white" stroke="${terminal ? color : "#152338"}" stroke-width="${terminal ? 3.2 : 1.3}"/><circle r="6" fill="transparent"/></g>`
    );
    // A diagonal row leaves each label's baseline pointing at its own
    // marker. Use it on tight horizontal runs before moving names away.
    const crowded = platforms.some((p) => p !== point && Math.abs(p[1] - y) < 6 && Math.abs(p[0] - x) < 58);
    pending.push({
      name,
      attributes,
      x,
      y,
      rx: radius + 1,
      ry: radius + 1,
      major: terminal,
      size: terminal ? 14 : round(10 + 2 * factor),
      preferred: !terminal && crowded ? ["up", "down"] : [],
      maxLeader: terminal ? 56 : 20
    });
  }
  // Names on opposite sides of a bend can compete for the same space.
  // Try both directions at full size before prioritizing the crowded stops
  // at a smaller size. Preserve terminals and keep the most complete layout.
  /**
   * Start with a fresh grid on every trial because earlier placements reserve
   * space. The first trial records omitted stops by object identity so a later
   * trial can give those names first choice of the available positions.
   */
  function placeLabels(labels: LabelRequest[], missed?: Set<LabelRequest>) {
    const layout = new LabelLayout(width, height, tracks, measure);
    for (const stop of labels) layout.markers.add(rectangle(stop.x, stop.y, stop.rx, stop.ry));
    for (const stop of labels) {
      if (!layout.place(stop)) {
        const placed = layout.place({
          ...stop,
          preferred: ["up", "down"],
          size: stop.major ? 11 : 10,
          maxLeader: stop.major ? 90 : 42
        });
        if (!placed) missed?.add(stop);
      }
    }
    return layout;
  }
  const missed = new Set<LabelRequest>();
  let layout = placeLabels(pending, missed);
  if (layout.names.length < pending.length && scale >= (data.schematic ? 1500 : 2600)) {
    const ends = pending.filter((p) => p.major);
    const local = pending.filter((p) => !p.major).reverse();
    const reverse = placeLabels([...ends, ...local]);
    if (reverse.names.length > layout.names.length) layout = reverse;
    if (layout.names.length < pending.length) {
      const compact = placeLabels([
        ...ends,
        ...local
          .sort((a, b) => Number(missed.has(b)) - Number(missed.has(a)))
          .map((stop) => ({ ...stop, size: 10.5 }))
      ]);
      if (compact.names.length > layout.names.length) layout = compact;
    }
  }
  // Fit to the actual lettering at this level. Store four rounded margins
  // in the catalog so the client never has to measure a live SVG.
  // Include the full route even where the collision pass omitted a name.
  const [left, top, right, bottom] = bounds(route.paths.flat().map((p) => screen(camera, p)));
  const margins: Insets = [9, 9, 9, 9];
  for (const [x, y, u, v] of layout.nameBoxes) {
    margins[0] = Math.max(margins[0], Math.ceil(left - x));
    margins[1] = Math.max(margins[1], Math.ceil(top - y));
    margins[2] = Math.max(margins[2], Math.ceil(u - right));
    margins[3] = Math.max(margins[3], Math.ceil(v - bottom));
  }
  const markup = `<g fill="none" stroke-linejoin="round" stroke-linecap="round" pointer-events="none"><path d="${path}" stroke="white" stroke-width="8"/><path d="${path}" stroke="${color}" stroke-width="5"/>${arrow}</g>
  <g data-caption="">${layout.leaders.join("")}</g>
  <g>${markers.join("")}</g>
  <g data-caption="" dominant-baseline="central" fill="#152338" stroke="white" stroke-width="3.2" paint-order="stroke" stroke-linejoin="round">${layout.names.join("")}</g>`;
  return { markup, margins };
}
