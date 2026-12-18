// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Coordinates cross three boundaries. Files store [longitude, latitude].
 * The geographic compiler projects them once into Mercator world units.
 * The schematic instead divides authored diagram positions by 1,000.
 * After that both views use screen() and world() for the camera transform.
 * A Box always holds [minimum X, minimum Y, maximum X, maximum Y].
 */
export type XY = [x: number, y: number];

/** Axis-aligned bounds in the coordinate system of the enclosed geometry. */
export type Box = [left: number, top: number, right: number, bottom: number];

/** Distances measured inward from a viewport or outward from a route, in pixels. */
export type Insets = [left: number, top: number, right: number, bottom: number];

/** Ordered vertices of a single trace. Include the first point again to close a ring. */
export type Path = XY[];

/**
 * One entry in public/zones/index.json. Paths are relative to the zone directory.
 * The geographic boundary controls coverage. An optional diagram and paper
 * pair adds a schematic without changing station IDs or geographic anchors.
 */
export type Zone = {
  id: string;
  name: string;
  /** City shown in the directory and picker when the regional name alone is ambiguous. */
  anchorCity?: string;
  /** Calendar-day average of rail trips across the zone. See the ridership table in docs/maintenance.md. */
  averageDailyRidership: number;
  /** Geographic landing point in longitude and latitude. */
  center: XY;
  /** Horizontal span of the landing view in degrees of longitude. */
  width: number;
  mobileCenter?: XY;
  boundary: Path;
  rail: string;
  coast: string;
  /** Shared geographic jurisdiction lines, compiled into the sheets alongside the coast. */
  borders?: string;
  annotations: string;
  sourceNotes: string;
  /** Credit OpenStreetMap on the map and on every export that uses its geographic data. */
  openStreetMap?: boolean;
  /** Optional local-hour timetable and its coverage notes. */
  timetable?: string;
  scheduleNote?: string;
  /** Display the civil hour used by the regional timetable, independent of the visitor's location. */
  localTime: string;
  /** Compile closer views for street rail with closely spaced stops on parallel blocks. */
  streetDetail?: boolean;
  diagram?: string;
  paper?: string;
  /** Optional geographic enlargement for the poster, in longitude and latitude. */
  /** Native pixels per longitude degree on the regional panel of a geographic export. */
  posterScale?: number;
  detail?: { name: string; center: XY; scale: number; width: number; height: number };
};

/** An operator or layer controlled by one visibility toggle. Several services can share it. */
export type Network = { id: string; name: string; color: string };

/** A selectable service. Its string ID joins the feed, schematic, catalog, SVG and URL. */
export type Route = {
  id: string;
  name: string;
  network: string;
  /**
   * Full polylines in the compiler. In the browser the catalog keeps only
   * two opposite bounding corners for fitting. Read stopSequences for
   * travel order since an individual polyline can run in either direction.
   */
  paths: Path[];
  /** Ordered station IDs per trunk or branch. Junctions can occur in two sections. */
  stopSequences: number[][];
  /** Where the route leaves the zone. A call at the boundary uses the same ID for both fields. */
  continuations?: { boundary: number; stop: number }[];
  /** Pixel overhang of the focused labels beyond route bounds at each sheet level. */
  margins?: Record<number, Insets>;
  /** Compact frames and asset IDs for scheduled short turns, if any. */
  variants?: { slots: number[]; artwork: string; paths: Path[]; margins: Record<number, Insets> }[];
  artwork?: string;
  approximate?: boolean;
  color?: string;
  note?: string;
};

/** The index in Rail.stations is the stable identifier. Names can repeat across lines. */
export type Station = { name: string; xy: XY; routes: string[] };

/** One feed snapshot. The two projections preserve station indices and route membership. */
export type Rail = { date: string; routes: Route[]; networks: Network[]; stations: Station[] };

/**
 * Geographic text anchor with a clockwise screen rotation and the minimum sheet scale for display.
 */
export type Place = [name: string, longitude: number, latitude: number, rotationDegrees: number, minScale: number];

/** Editorial text overrides and placement hints. They leave the underlying station names intact. */
export type Annotations = {
  labels: Record<string, string>;
  align: Record<string, string>;
  /** Station names in descending placement priority. Changing the order affects which fit. */
  major: string[];
  places: Place[];
  water: Place[];
  minorNetworks: string[];
  compact?: Record<string, string>;
  aliases?: Record<string, string[]>;
  badges?: [routeId: string, text: string, longitude: number, latitude: number][];
};

/** User-facing visibility and focus shared by the viewer and exports. */
export type View = {
  visible: Set<string>;
  showNames: boolean;
  /** Monday midnight is zero. Undefined keeps all services visible. */
  hour?: number;
  /** Index into rail.stations. Zero is a valid station. A pin and a line focus are exclusive. */
  selected?: number;
  highlight?: string;
};

/** One projection and its ID lookups. The browser loads a reduced copy from the compiled catalog. */
export type ZoneData = {
  zone: Zone;
  schematic?: boolean;
  /** Route ID to representative route color for crowded overview trunks. Build only. */
  trunks?: Record<string, string>;
  rail: Rail;
  /** One polygon per entry. Its first ring encloses land and inner rings cut holes. */
  coast: Path[][];
  labels: Annotations;
  routes: Map<string, Route>;
  networks: Map<string, Network>;
};

/** Center in projection units, scale in CSS pixels per unit, and viewport size in CSS pixels. */
export type Camera = {
  center: XY;
  scale: number;
  width: number;
  height: number;
  /** The print compiler assigns each station to exactly one panel. Interactive sheets omit this. */
  printStation?: (point: XY) => boolean;
};
const rad = Math.PI / 180;

/** Convert longitude and latitude in degrees to Mercator units with positive Y pointing south. */
export const project = ([lon, lat]: XY): XY => [lon, -Math.asinh(Math.tan(lat * rad)) / rad];

/** Recover geographic coordinates for URLs and the local scale bar. Schematic points bypass this. */
export const unproject = ([x, y]: XY): XY => [x, Math.atan(Math.sinh(-y * rad)) / rad];

/** Map a world position to pixels relative to the top left of this camera. */
export const screen = (c: Camera, [x, y]: XY): XY => [
  (x - c.center[0]) * c.scale + c.width / 2,
  (y - c.center[1]) * c.scale + c.height / 2
];

/** Invert screen() for pointer anchoring and world-space bounds checks. */
export const world = (c: Camera, [x, y]: XY): XY => [
  (x - c.width / 2) / c.scale + c.center[0],
  (y - c.height / 2) / c.scale + c.center[1]
];

/** Enclose a nonempty path in its own coordinate system, without stroke or text padding. */
export function bounds(path: Path): Box {
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity;
  for (const [x, y] of path) {
    l = Math.min(l, x);
    r = Math.max(r, x);
    t = Math.min(t, y);
    b = Math.max(b, y);
  }
  return [l, t, r, b];
}

/** Test for positive overlap. Boxes sharing only an edge leave each other clear. */
export const intersects = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/**
 * Choose a 1, 2 or 5 multiple near 105 pixels. Correct miles per degree
 * at the camera latitude because Mercator scale varies from north to south.
 */
export function scaleBar(c: Camera) {
  const milesPerPx = (69.1707 * Math.cos(unproject(c.center)[1] * rad)) / c.scale;
  const target = milesPerPx * 105;
  const power = 10 ** Math.floor(Math.log10(target));
  const miles = (target / power >= 5 ? 5 : target / power >= 2 ? 2 : 1) * power;
  return { label: +miles.toPrecision(3) + " mi", length: Math.round(miles / milesPerPx) };
}

/**
 * Douglas–Peucker simplification. The tolerance uses the input coordinates,
 * so callers can simplify a coastline in projected degrees or a drawn lane in
 * pixels. Only endpoints are guaranteed to survive. Split at junctions first.
 */
export function simplify(points: Path, tolerance: number): Path {
  if (points.length < 3) return points;
  const limit = tolerance ** 2;
  const keep = new Set([0, points.length - 1]);
  function visit(a: number, b: number) {
    const [x, y] = points[a],
      dx = points[b][0] - x,
      dy = points[b][1] - y;
    const len = dx * dx + dy * dy;
    let largest = limit,
      idx = 0;
    for (let i = a + 1; i < b; i++) {
      const u = points[i][0] - x,
        v = points[i][1] - y;
      const k = len ? Math.max(0, Math.min(1, (u * dx + v * dy) / len)) : 0;
      const d = (u - k * dx) ** 2 + (v - k * dy) ** 2;
      if (d > largest) {
        largest = d;
        idx = i;
      }
    }
    if (idx) {
      keep.add(idx);
      visit(a, idx);
      visit(idx, b);
    }
  }
  visit(0, points.length - 1);
  return points.filter((_, i) => keep.has(i));
}

/** Escape text and double-quoted attributes before assembling SVG from feed data. */
export const esc = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
