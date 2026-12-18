// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Compile authored octilinear coordinates and coast art into schematic sheets. */
import { esc, screen, type Camera, type ZoneData, type XY, type Path, type Box } from "./geo";
import { corridors } from "./rail-graph";
import { drawCorridors } from "./corridors";
import { drawStations, railLayers } from "./stations";
import { stateBorders } from "./borders";
import type { TextWidth } from "./labels";

type PaperLabel = [text: string, x: number, y: number, rotationDegrees: number];
type Segment = { routes: string[]; path: Path };

/** Output from scripts/diagram.py. The station keys are indices in the geographic station array. */
export type Art = {
  stations: Record<string, { xy: XY; side: string; angle: number }>;
  segments: Segment[];
};

/** Authored diagram units. Paint coast as water first, then restore land with the island paths. */
export type Paper = {
  extent: Box;
  focus: XY;
  coast: string[];
  islands: string[];
  /** Open traces in the same diagram units as the shoreline and station anchors. */
  borders: Path[];
  names: PaperLabel[];
  waterNames: PaperLabel[];
  trunks?: Record<string, string>;
  colors: Record<string, string>;
};
const scaleDown = ([x, y]: XY): XY => [x / 1000, y / 1000];
const water = "#c5e6f0",
  land = "#fff";

/**
 * Pair the geographic catalog with separately authored positions. Keep the
 * original route IDs for filtering and preserve station array order so a pin
 * survives a projection switch. Cache the shared graph across native scales.
 */
export class Diagram {
  readonly data: ZoneData;
  readonly limits: Box;
  readonly focus: XY;
  private readonly borders: Path[];
  readonly edges: ReturnType<typeof corridors>;
  constructor(
    readonly source: ZoneData,
    readonly art: Art,
    readonly paper: Paper,
    readonly measure: TextWidth
  ) {
    this.edges = corridors(art);
    const routes = source.rail.routes.map((r) => ({
      ...r,
      paths: art.segments.filter((g) => g.routes.includes(r.id)).map((g) => g.path.map(scaleDown)),
      color: paper.colors[r.id] || r.color
    }));
    const networks = source.rail.networks.map((n) => (n.id === "amtrak" ? { ...n, color: "#192f55" } : n));
    const stations = source.rail.stations.map((st, i) => ({ ...st, xy: scaleDown(art.stations[i].xy) }));
    this.data = {
      ...source,
      schematic: true,
      trunks: paper.trunks,
      networks: new Map(networks.map((n) => [n.id, n])),
      rail: { ...source.rail, routes, stations, networks },
      routes: new Map(routes.map((r) => [r.id, r]))
    };
    this.limits = paper.extent.map((x) => x / 1000) as Box;
    this.focus = scaleDown(paper.focus);
    this.borders = paper.borders.map((line) => line.map(scaleDown));
  }

  /**
   * Use one rounded silhouette for the page and its halo. Only the neutral
   * paper is blurred. The coast polygons intentionally extend past the
   * diagram, so drawing a second, unmasked copy leaks water into the margin.
   * All coordinates below are in sheet pixels. Scale just the authored art.
   */
  private background(camera: Camera) {
    const { width, height, scale } = camera;
    const [left, top, right, bottom] = this.limits;
    const [cx, cy] = screen(camera, [(left + right) / 2, (top + bottom) / 2]);
    const [originX, originY] = screen(camera, [0, 0]);
    // Leave room for the longest rotated terminal names on small sheets.
    const halfWidth = Math.min(width / 2 - 10, ((right - left) * scale) / 2 + Math.max(68, scale * 0.064));
    const halfHeight = Math.min(height / 2 - 10, ((bottom - top) * scale) / 2 + Math.max(62, scale * 0.04));
    const shape = `x="${cx - halfWidth}" y="${cy - halfHeight}" width="${halfWidth * 2}" height="${halfHeight * 2}" rx="${scale * 0.13}"`;
    const paths = (polygons: string[], fill: string) => polygons.map((d) => `<path fill="${fill}" d="${d}"/>`).join("");
    // Keep the filter ID distinct from window.blur. The viewer removes
    // names that could shadow browser APIs when it sanitizes a sheet.
    const halo = scale < 2500 ? `<rect ${shape} fill="white" filter="url(#paperBlur)" opacity=".7"/>` : "";
    return `<rect width="${width}" height="${height}" fill="#e9eef1"/>
      <defs>
        <clipPath id="coverage"><rect ${shape}/></clipPath>
        <filter id="paperBlur"><feGaussianBlur stdDeviation="5"/></filter>
      </defs>
      ${halo}
      <g id="paper" clip-path="url(#coverage)">
        <rect width="${width}" height="${height}" fill="${land}"/>
        <g transform="translate(${originX} ${originY}) scale(${scale / 1000})">
          ${paths(this.paper.coast, water)}${paths(this.paper.islands, land)}
        </g>
        ${stateBorders(camera, this.borders)}
      </g>`;
  }

  /** Render one native SVG. Reserve rail lettering first and place optional context in the gaps. */
  draw(camera: Camera) {
    const { width, height, scale } = camera;
    const tracks = drawCorridors(this.edges, this.data, camera);
    const stops = drawStations(this.data, camera, tracks, this.measure, this.art.stations);
    const { layout } = stops;
    const places: string[] = [];
    const size = Math.max(9, Math.min(15, 13 * Math.sqrt(scale / 1000)));
    const location = ([name, x, y, angle]: Paper["names"][number], sea: boolean) => {
      if (!sea && ["BROOKLYN", "BRONX", "QUEENS", "MANHATTAN"].includes(name) && scale < 1600) return;
      const [cx, cy] = screen(camera, scaleDown([x, y]));
      const half = (this.measure(name, 640, size) + size * 0.25 * name.length) / 2 + 2;
      const rx = angle ? size * 0.7 : half;
      const ry = angle ? half : size * 0.7;
      const area: Box = [cx - rx, cy - ry, cx + rx, cy + ry];
      if (!layout.clear(area)) return;
      layout.booked.add(area);
      places.push(
        `<text transform="translate(${cx} ${cy}) rotate(${angle})" font-size="${size}" font-weight="640" letter-spacing="${size * 0.25}" text-anchor="middle" fill="${sea ? "#518498" : "#8595a1"}">${esc(name)}</text>`
      );
    };
    this.paper.names.forEach((item) => location(item, false));
    this.paper.waterNames.forEach((item) => location(item, true));
    const title = esc(this.data.zone.name);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Inter,Arial,sans-serif" role="img" aria-label="${title} passenger rail schematic">
      ${this.background(camera)}
      <g data-context="" dominant-baseline="central">${places.join("")}</g>
      ${railLayers(tracks, stops)}
    </svg>`;
  }
}
