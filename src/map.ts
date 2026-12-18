// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Geographic sheet compiler. Inputs come from one projected zone. */
import type { LabelLayout, TextWidth } from "./labels";
import { rectangle as rect } from "./layout-grid";
import { drawStations, railLayers } from "./stations";
import { geographicCorridors } from "./rail-graph";
import { drawCorridors } from "./corridors";
import { stateBorders } from "./borders";
import {
  bounds,
  esc,
  intersects,
  project,
  screen,
  simplify,
  world,
  type Box,
  type Camera,
  type Path,
  type Place,
  type XY,
  type ZoneData
} from "./geo";
const land = "#fafaf7",
  water = "#bee2ee";

const round = (v: number) => Math.round(v * 10) / 10;
const coords = ([x, y]: XY) => round(x) + "," + round(y);

/** Encode coastlines in tenths of a pixel. Quantize each absolute point
 * before taking differences so even very long rings have no rounding drift.
 * One relative lineto command then carries all the remaining vertices. */
function coastPath(ring: Path) {
  let x = Math.round(ring[0][0] * 10);
  let y = Math.round(ring[0][1] * 10);
  const move = `M${x} ${y}`;
  const segments: string[] = [];
  for (let i = 1; i < ring.length; i++) {
    const nextX = Math.round(ring[i][0] * 10);
    const nextY = Math.round(ring[i][1] * 10);
    segments.push(`${nextX - x} ${nextY - y}`);
    x = nextX;
    y = nextY;
  }
  return move + "l" + segments.join(" ") + "Z";
}

/** Soften the zone mask without altering the geographical shoreline. */
function roundedBoundary(path: Path, radius: number) {
  let d = "M" + coords(path[0]);
  for (let i = 1; i < path.length - 1; i++) {
    const [x, y] = path[i];
    function trim([a, b]: XY): XY {
      const t = Math.min(0.4, radius / (Math.hypot(a - x, b - y) || 1));
      return [x + (a - x) * t, y + (b - y) * t];
    }
    d += "L" + coords(trim(path[i - 1])) + "Q" + coords(path[i]) + " " + coords(trim(path[i + 1]));
  }
  return d + "L" + coords(path[path.length - 1]);
}
const toPath = (p: Path, c: Camera) => p.map((pt) => screen(c, pt));

/**
 * Build the geographic graph and coastline once per zone. Rail and coast
 * vertices are already projected. The zone boundary and editorial labels
 * still use longitude and latitude and must be projected before drawing.
 */
export class Cartography {
  private readonly coast;
  private readonly tracks;
  private readonly boundary;
  constructor(
    readonly data: ZoneData,
    readonly measure: TextWidth,
    private readonly borders: Path[] = []
  ) {
    this.boundary = data.zone.boundary.map(project);
    this.coast = data.coast.map((rings) => ({
      box: bounds(rings[0]),
      levels: [0.0032, 0.0011, 0].map((t) =>
        rings.map((ring) => (t ? simplify(ring, t) : ring)).filter((ring) => ring.length > 3)
      )
    }));
    this.tracks = geographicCorridors(data.rail);
  }

  /**
   * Cull polygons using a padded viewport in world units, then choose the
   * shoreline detail by scale. The same landscape supplies both the muted
   * surround and the sharp interior, keeping islands aligned across the mask.
   */
  private background(c: Camera) {
    const { width: w, height: h, scale: s } = c;
    const box: Box = [...world(c, [-70, -70]), ...world(c, [w + 70, h + 70])];
    const level = s < 550 ? 0 : s < 1900 ? 1 : 2;
    const blur = s < 2000;
    const coast: string[] = [];
    const surround: string[] = [];
    for (const group of this.coast) {
      if (!intersects(group.box, box)) continue;
      for (const ring of group.levels[level]) {
        const path = toPath(ring, c);
        coast.push(coastPath(path));
        // The surround is blurred by six pixels. Simplify only this copy
        // to avoid sending the detailed coastline twice on overview sheets.
        if (blur) {
          const outline = simplify(path, 1.5);
          if (outline.length > 3) surround.push(coastPath(outline));
        }
      }
    }
    const sea = '<rect x="-100" y="-100" width="' + (w + 200) + '" height="' + (h + 200) + '" fill="' + water + '"/>';
    const landscape = (rings: string[]) =>
      sea + '<path fill="' + land + '" fill-rule="evenodd" transform="scale(.1)" d="' + rings.join("") + '"/>';
    const geography = landscape(coast);
    const maskArea = toPath(this.boundary, c);
    const mask = roundedBoundary([...maskArea, maskArea[0], maskArea[1]], s * 0.09) + "Z";
    // Blur the geography beyond the current zone without shifting any coordinates.
    const outside = maskArea.some(([x, y], i) => {
      const [u, z] = maskArea[(i + 1) % maskArea.length];
      return Math.max(x, u) > -10 && Math.min(x, u) < w + 10 && Math.max(y, z) > -10 && Math.min(y, z) < h + 10;
    });
    const borders = stateBorders(c, this.borders);
    if (!outside) return geography + borders;
    // A zoomed-out viewBox can extend well beyond the native sheet. Coast
    // polygons reach farther still. Bound the muted copy and its filter
    // output together so neither can paint outside the sheet.
    const sheet = `x="0" y="0" width="${w}" height="${h}"`;
    // Posters have tighter margins than interactive sheets. The outer half
    // of the stroke uses 40% of the smallest margin, leaving room for four
    // standard deviations of blur before the edge. Cap the cost on close-ups.
    const [left, top, right, bottom] = bounds(maskArea);
    const margin = Math.max(0, Math.min(left, top, w - right, h - bottom));
    const feather = Math.min(margin / 8, 24);
    // At overview scales the halo blurs the coast under a sharp copy.
    // Close-ups can draw the detailed coast just once. The mask combines
    // a translucent surround with a completely opaque interior.
    const interior = `<g clip-path="url(#coverage)">${blur ? geography : `<rect ${sheet} fill="white"/>`}</g>`;
    const backdrop = blur ? `<g filter="url(#unmapped)">${landscape(surround)}</g>` : geography;
    return `<rect ${sheet} fill="#e9eef1"/>
    <defs>
      <clipPath id="coverage"><path id="zoneBoundary" d="${mask}"/></clipPath>
      <filter id="unmapped" filterUnits="userSpaceOnUse" ${sheet}>
        <feGaussianBlur stdDeviation="6"/>
      </filter>
      <filter id="feather" filterUnits="userSpaceOnUse" ${sheet}>
        <feGaussianBlur stdDeviation="${feather}"/>
      </filter>
      <mask id="surround" maskUnits="userSpaceOnUse" ${sheet}>
        <path d="${mask}" opacity=".3" fill="white" stroke="white" stroke-width="${margin * 0.8}"
          stroke-linejoin="round" filter="url(#feather)"/>
        ${blur ? "" : interior}
      </mask>
    </defs>
    <g mask="url(#surround)">${backdrop}</g>
    ${blur ? interior : ""}
    <g clip-path="url(#coverage)">${borders}</g>`;
  }

  /** Station lettering has first claim on the paper. Context is optional. */
  private placeNames(c: Camera, layout: LabelLayout) {
    const { width: w, height: h, scale: s } = c;
    const { labels } = this.data;
    const locations: string[] = [];
    const scaleFactor = Math.min(1.25, Math.max(0.62, Math.sqrt(s / 1150)));
    const textWidth = this.measure;
    function placeLabel(tuple: Place, sea: boolean) {
      const [name, lon, lat, angle, min] = tuple;
      if (s < min) return;
      const [x, y] = screen(c, project([lon, lat]));
      if (x < 0 || x > w || y < 0 || y > h) return;
      const fs = round(Math.min(15, Math.max(9, (sea ? 12 : 11.5) * scaleFactor)));
      const spacing = fs * 0.24;
      const len = textWidth(name, 640, fs) + spacing * name.length;
      const a = (angle * Math.PI) / 180;
      const b = rect(x, y, (Math.abs(Math.cos(a)) * len) / 2 + fs * 0.7, (Math.abs(Math.sin(a)) * len) / 2 + fs * 0.65);
      if (!layout.clear(b)) return;
      layout.booked.add(b);
      locations.push(
        `<text transform="translate(${coords([x, y])}) rotate(${angle})" font-size="${fs}" letter-spacing="${round(spacing)}" font-weight="640" text-anchor="middle" fill="${sea ? "#508198" : "#97a1a8"}" stroke="${sea ? water : land}" stroke-width="3.2">${esc(name)}</text>`
      );
    }
    for (const item of labels.water) placeLabel(item, true);
    for (const item of labels.places) placeLabel(item, false);
    return locations.join("");
  }

  /**
   * Snap an annotation to its own route, allowing up to 62 CSS pixels
   * of travel around a congested station. A badge can cover its line.
   */
  private badges(camera: Camera, layout: LabelLayout) {
    if (camera.scale < 820 || camera.scale > 6000) return "";
    const { labels, networks, routes } = this.data;
    const badges: string[] = [];
    for (const [id, label, lon, lat] of labels.badges ?? []) {
      const route = routes.get(id);
      if (!route) continue;
      const anchor = screen(camera, project([lon, lat]));
      const half = this.measure(label, 760, 9.5) / 2 + 5;
      const candidate = badgePosition(camera, layout, route.paths, anchor, half);
      if (!candidate) continue;
      layout.booked.add(rect(...candidate, half + 4, 10));
      const color = (camera.scale >= 950 && route.color) || networks.get(route.network)!.color;
      badges.push(`<g data-net="${route.network}" data-route="${id}" transform="translate(${coords(candidate)})">
        <rect x="${-half}" y="-8" width="${half * 2}" height="16" rx="4" fill="${color}" stroke="white" stroke-width="1.3"/>
        <text fill="white" font-weight="760" text-anchor="middle" font-size="9.5" y="3.5">${esc(label)}</text>
      </g>`);
    }
    return badges.join("");
  }

  /**
   * Render a complete geographic SVG. Reserve track and station space before fitting context labels.
   */
  draw(camera: Camera, locator = "") {
    const { width, height } = camera;
    const tracks = drawCorridors(this.tracks, this.data, camera);
    const stops = drawStations(this.data, camera, tracks, this.measure);
    const places = this.placeNames(camera, stops.layout);
    const badges = this.badges(camera, stops.layout);
    const title = esc(this.data.zone.name);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Inter,Arial,sans-serif" role="img" aria-label="${title} passenger rail map">
      <g>${this.background(camera)}${locator}</g>
      <g data-context="" stroke-linejoin="round" paint-order="stroke" dominant-baseline="central">${places}</g>
      ${railLayers(tracks, stops)}
      <g data-context="">${badges}</g>
    </svg>`;
  }
}

/** Sample only segments near the requested badge, at most four pixels apart. */
function badgePosition(camera: Camera, layout: LabelLayout, paths: Path[], [ax, ay]: XY, half: number) {
  let best = 62;
  let candidate: XY | undefined;
  for (const path of paths) {
    for (let index = 1; index < path.length; index++) {
      const [x, y] = screen(camera, path[index - 1]);
      const [endX, endY] = screen(camera, path[index]);
      if (
        !intersects(
          [Math.min(x, endX), Math.min(y, endY), Math.max(x, endX), Math.max(y, endY)],
          rect(ax, ay, best, best)
        )
      )
        continue;
      const steps = Math.ceil(Math.hypot(endX - x, endY - y) / 4);
      for (let step = 0; step < steps; step++) {
        const cx = x + ((endX - x) * step) / steps;
        const cy = y + ((endY - y) * step) / steps;
        const distance = Math.hypot(cx - ax, cy - ay);
        if (distance > best || cx < half + 8 || cx > camera.width - half - 8 || cy < 16 || cy > camera.height - 16)
          continue;
        if (!layout.clear(rect(cx, cy, half + 3, 10), true)) continue;
        best = distance;
        candidate = [cx, cy];
      }
    }
  }
  return candidate;
}
