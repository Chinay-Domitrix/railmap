// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Build-only station layer shared by the two maps. Station IDs are source
 * array indices, so sorting for layout must never reorder the source data.
 * Keep the SVG attributes in sync with the viewer's filters and hit testing.
 */
import { screen, type Camera, type XY, type ZoneData } from "./geo";
import type { drawCorridors } from "./corridors";
import { LabelLayout, type TextWidth } from "./labels";
import { rectangle, type Occupied } from "./layout-grid";

type Tracks = ReturnType<typeof drawCorridors>;
type Hints = Record<string, { side: string }>;
const round = (value: number) => Math.round(value * 10) / 10;
const ink = "#152338";
const schematicSides: Record<string, string> = {
  "Grand Central": "ne",
  "New Haven": "s",
  "Port Jervis": "w",
  Hoboken: "s",
  "Newark Liberty Airport": "w",
  Jamaica: "se",
  "New Rochelle": "se",
  "Atlantic Terminal": "s",
  Stamford: "n",
  Bridgeport: "n",
  "Princeton Junction": "w",
  "World Trade Center": "sw"
};

/**
 * Rank editorial landmarks, inter-operator transfers, regional stations and
 * local stops in that order. The original index breaks ties deterministically.
 * The first 30 landmarks receive hub symbols and the first seven larger text.
 */
function stationPriority(data: ZoneData, reserveShuttles: boolean) {
  const { routes, labels, rail } = data;
  // A two-stop shuttle loses its only visual anchors if more frequent local
  // services claim both platforms first. A short branch of a longer service
  // does not qualify. Print already places every stop on its own tracks.
  const shuttles = new Set(
    rail.routes.filter((r) => r.stopSequences.length === 1 && r.stopSequences[0].length === 2).map((r) => r.id)
  );
  return rail.stations
    .map((station, index) => {
      const networks = [...new Set(station.routes.map((id) => routes.get(id)!.network))];
      const rank = labels.major.indexOf(station.name);
      const transfer = networks.length > 1;
      const hub = rank >= 0 && rank < 30;
      const local = networks.every((id) => labels.minorNetworks.includes(id));
      const shuttle = reserveShuttles && local && station.routes.some((id) => shuttles.has(id));
      const localRank = shuttle ? 100 : station.routes.length;
      const priority = rank >= 0 ? 2000 - rank : transfer ? 1000 : local ? localRank : 500;
      return { station, index, networks, rank, transfer, hub, local, priority, shuttle };
    })
    .sort((a, b) => b.priority - a.priority || a.index - b.index);
}
type Stop = ReturnType<typeof stationPriority>[number];

/**
 * Choose which station names to place at this scale. All stations remain
 * searchable regardless of their label priority.
 */
function showName(stop: Stop, scale: number, schematic: boolean) {
  if (stop.rank >= 0 || stop.transfer) return true;
  if (stop.networks.includes("subway")) return scale >= (schematic ? 1500 : 2600);
  if (stop.local) return scale >= (schematic ? 700 : 1500);
  return scale >= 390;
}

/**
 * Suggest label positions in order. A schematic can override crowded hubs
 * by scale, point edge labels inward and supply a per-platform direction.
 * LabelLayout still rejects any candidate that collides with a prior claim.
 */
function placementHints(stop: Stop, data: ZoneData, scale: number, hints?: Hints) {
  const { name, xy } = stop.station;
  const { align } = data.labels;
  if (!hints) return [align[name]];
  const side = hints[stop.index].side;
  const [left, right] = [0, 1.8];
  const inward = xy[0] < left + 0.09 ? "e" : xy[0] > right - 0.09 ? "w" : "";
  const preferred: Record<string, string> = {
    "Secaucus Junction": scale < 1500 ? "sw" : "ne",
    "Penn Station": scale < 1600 ? "nw" : "sw",
    "Newark Penn": scale < 1500 ? "w" : "sw"
  };
  return [preferred[name], schematicSides[name], inward, side, align[name]];
}

/**
 * A platform can share a survey point with another stop, and a rounded
 * corner need not pass through its control point. Try both directions
 * along the tangent first. The rest of each ring handles bends and forks.
 * The search radius bounds displacement in print pixels, independently
 * of projection scale. Only the printed marker moves, never the source.
 */
export function printPosition(
  anchor: XY,
  radians: number,
  halfSize: XY,
  markers: Occupied,
  serving: Occupied[],
  name: string
): XY {
  for (let radius = 0; radius <= 64; radius += 2) {
    const steps = Math.max(1, Math.ceil((radius * Math.PI) / 2));
    for (let step = 0; step < steps; step++) {
      const angle = radians + (step * Math.PI) / steps;
      for (const sign of [1, -1]) {
        const x = round(anchor[0] + sign * radius * Math.cos(angle));
        const y = round(anchor[1] + sign * radius * Math.sin(angle));
        if (markers.hits(rectangle(x, y, ...halfSize))) continue;
        const center = rectangle(x, y, 0.1, 0.1);
        if (serving.some((lane) => lane.hits(center))) return [x, y];
      }
    }
  }
  throw Error("No clear print position on the serving tracks for " + name);
}

/**
 * Reserve all visible symbols before placing any names. This lets a quiet
 * station keep its dot even beside a high-priority label. Collision tests
 * use native sheet pixels after shifting each platform to its serving lanes.
 * Return the occupied layout as well as SVG so place names can fill the gaps.
 */
export function drawStations(data: ZoneData, camera: Camera, tracks: Tracks, measure: TextWidth, hints?: Hints) {
  const { width, height, scale, printStation } = camera;
  const schematic = !!data.schematic;
  const layout = new LabelLayout(width, height, tracks.occupied, measure);
  const zoom = Math.sqrt(scale / (schematic ? 1000 : 1150));
  const factor = Math.min(1.32, Math.max(0.65, zoom));
  const detailed = scale >= (schematic ? 1450 : 2600);
  const markers: string[] = [];
  const shuttleMarkers: string[] = [];
  const pending = [];
  for (const stop of stationPriority(data, detailed && !printStation)) {
    const { station, index, networks, rank, hub, transfer, local } = stop;
    if (printStation && !printStation(station.xy)) continue;
    if (!detailed && local && networks.includes("subway") && rank < 0) continue;
    if (scale < 390 && rank < 0 && local) continue;
    if (!detailed && scale < (schematic ? 700 : 1500) && local && rank < 0 && !transfer) continue;
    const [px, py] = screen(camera, station.xy);
    const track = tracks.platform(px, py, station.routes);
    let x = round(px + (track?.dx ?? 0));
    let y = round(py + (track?.dy ?? 0));
    const major = hub || transfer;
    const radius = round((major ? 5.15 : local ? 2.5 : 3.3) * factor);
    const interchange = transfer || (hub && station.routes.length > 4);
    const halfLength = round(Math.max(interchange ? radius * 1.75 : radius, (track?.wide ?? 0) / 2 + 0.8));
    const angle = round(track?.angle ?? 0);
    // An interchange is a capsule across the serving stripes. Project its
    // straight section onto the page axes, then add the circular ends.
    const radians = (angle * Math.PI) / 180;
    const rx = radius + (halfLength - radius) * Math.abs(Math.sin(radians));
    const ry = radius + (halfLength - radius) * Math.abs(Math.cos(radians));
    const halfSize: XY = [rx + 1.4, ry + 1.4];
    if (printStation) {
      const serving = station.routes.map((id) => tracks.routeInk.get(id)!);
      [x, y] = printPosition([x, y], radians, halfSize, layout.markers, serving, station.name);
    } else if (!stop.shuttle) {
      // A local stop can sit on the outer lane of a shared corridor.
      // Suppress it only for a separate crossing over the stop.
      const box = rectangle(x, y, ...halfSize);
      if (
        (local || networks.every((id) => id === "path")) &&
        (schematic || !track?.regional) &&
        tracks.mainline.hits(box)
      )
        continue;
      if (layout.markers.hits(box)) continue;
    }
    layout.markers.add(rectangle(x, y, ...halfSize));
    const attributes = `data-st="${index}" data-net="${networks.join(" ")}"`;
    const outline = major ? 1.85 : local ? 1.1 : 1.4;
    // Paint the symbol directly. An extra group per stop increases the
    // number of nodes Chromium has to style before the first map frame.
    const paint = `fill="white" stroke="${ink}" stroke-width="${outline}"`;
    const symbol =
      halfLength > radius
        ? `<rect ${paint} transform="rotate(${angle})" x="${-radius}" y="${-halfLength}" width="${2 * radius}" height="${2 * halfLength}" rx="${radius}"/>`
        : `<circle ${paint} r="${radius}"/>`;
    // Draw shuttle endpoints behind larger interchanges. Their rectangular
    // clearance can cover a free corner of a rotated pill. Where the symbols
    // actually touch, the hub masks the inset and keeps its own hit target.
    (stop.shuttle ? shuttleMarkers : markers).push(
      `<g ${attributes} transform="translate(${x} ${y})">${symbol}<circle r="${Math.max(5, radius)}" fill="transparent"/></g>`
    );
    if (showName(stop, scale, schematic)) pending.push({ stop, x, y, rx, ry, attributes, major });
  }

  // Nearby subway platforms can share a street name. Suppress a repeat
  // only after the first instance has actually found room for its label.
  const requests = [];
  const printed = new Map<string, XY[]>();
  for (const { stop, x, y, rx, ry, attributes, major } of pending) {
    const { station, local, rank, hub } = stop;
    const name = station.name;
    if (!printStation && local && printed.get(name)?.some(([a, b]) => Math.hypot(a - x, b - y) < 105)) continue;
    const title =
      schematic && name === "New Haven-State St"
        ? "State St"
        : schematic && name === "Secaucus Junction" && scale < 1350
          ? "Secaucus"
          : data.labels.labels[name] || name;
    const headline = rank >= 0 && rank < 7;
    const baseSize = headline ? 14 : hub ? 12.8 : major ? 12 : local ? 10.4 : 11.25;
    const size = round(Math.max(headline ? 11.8 : hub ? 10.5 : 9.25, baseSize * Math.min(1.1, Math.sqrt(factor))));
    const request = {
      name: title,
      attributes,
      x,
      y,
      rx,
      ry,
      size,
      major,
      preferred: placementHints(stop, data, scale, hints),
      maxLeader: headline || hub ? 28 : major ? 26 : rank >= 0 ? 22 : detailed ? 20 : 4
    };
    if (printStation) {
      requests.push({
        ...request,
        name: data.labels.labels[name] || name,
        preferred: [...request.preferred, "up", "down"],
        maxLeader: 215
      });
      continue;
    }
    const shortName = data.labels.compact?.[name];
    const compact = {
      ...request,
      name: shortName || title,
      size: major ? Math.min(size, detailed ? 12 : 10.7) : Math.min(size, 10.5)
    };
    // Each successful placement commits its boxes immediately. Stop at the
    // first success so a fallback cannot reserve a second copy of the name.
    const placed =
      layout.place(request) ||
      (headline && !detailed && layout.place({ ...request, size: 9.5, maxLeader: 48 })) ||
      ((shortName || major || detailed) && layout.place(compact)) ||
      // Allow a longer leader for the two highest-priority stations when
      // the surrounding tracks leave no room for a nearby label.
      (schematic && rank >= 0 && rank < 2 && !detailed && layout.place({ ...request, size: 9.5, maxLeader: 96 })) ||
      (hub && layout.place({ ...compact, maxLeader: headline ? 68 : 42 }));
    if (placed) {
      if (!printed.has(name)) printed.set(name, []);
      printed.get(name)!.push([x, y]);
    }
  }
  return { layout: printStation ? layout.placeAll(requests) : layout, markers: shuttleMarkers.concat(markers) };
}

/**
 * Preserve this order. The viewer uses the sibling before #targets as the
 * dimmable rail layer and places a selected service directly above it.
 */
export function railLayers(tracks: Tracks, { layout, markers }: ReturnType<typeof drawStations>) {
  return `<g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <g>${tracks.tracks.join("")}</g><g id="targets">${tracks.targets.join("")}</g>
  </g>
  <g>${layout.leaders.join("")}</g>
  <g>${markers.join("")}</g>
  <g dominant-baseline="central" fill="${ink}" stroke="white" stroke-width="3.2" paint-order="stroke" stroke-linejoin="round">${layout.names.join("")}</g>`;
}
