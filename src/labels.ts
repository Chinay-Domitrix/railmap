// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Shared station lettering for both projections, in native sheet pixels.
 * Pass 1 reserves every visible marker. Pass 2 places names, busiest first.
 * Place names and line badges get the remaining space. A candidate may
 * never cover another label, a stop or a painted lane (including curves).
 */
import { esc, type Box, type XY } from "./geo";
import { Occupied, rectangle } from "./layout-grid";

/** Width in native pixels, measured for the bundled font, requested weight and font size. */
export type TextWidth = (name: string, weight: number, pixels: number) => number;

/**
 * One candidate label. The marker center, half extents and maximum leader length use sheet pixels.
 */
export type LabelRequest = {
  name: string;
  /** Trusted SVG data attributes for visibility, selection and click targets. */
  attributes: string;
  x: number;
  y: number;
  /** Axis-aligned half extents of the rotated station symbol. */
  rx: number;
  ry: number;
  size: number;
  major: boolean;
  /** Compass directions for horizontal text, or up/down for a 45-degree baseline. */
  preferred: string[];
  maxLeader: number;
};

type Lettering = { lines: string[]; width: number; height: number };
type Position = {
  x: number;
  y: number;
  angle: number;
  anchor: string;
  boxes: Box[];
  leader?: [XY, XY];
};
const round = (n: number) => Math.round(n * 10) / 10;
const compass = ["e", "w", "ne", "sw", "nw", "se", "n", "s"];

/** Keep words intact and balance line lengths. Avoid dangling street suffixes. */
function lettering(name: string, size: number, measure: (text: string) => number) {
  const single = { lines: [name], width: measure(name), height: size * 1.24 };
  const choices = [single];
  let best: Lettering | undefined;
  for (const space of name.matchAll(/ /g)) {
    const lines = [name.slice(0, space.index), name.slice(space.index + 1)];
    if (lines.some((line) => line.length < 3 && line !== "NY")) continue;
    const width = Math.max(...lines.map(measure));
    if (width < single.width * 0.78 && (!best || width < best.width)) {
      best = { lines, width, height: size * 2.45 };
    }
  }
  if (best) choices.push(best);
  return choices;
}

/**
 * The diagonal station strings used on commuter branches are tightly
 * packed. Reserve the rotated text itself, not its large enclosing square.
 */
function diagonal(stop: LabelRequest, text: Lettering, up: boolean): Position {
  const sign = up ? 1 : -1;
  const x = stop.x + sign * (stop.rx + 8);
  const y = stop.y - sign * (stop.ry + 8);
  const boxes: Box[] = [];
  const steps = Math.ceil(text.width / 3);
  const radius = text.height * 0.36 + 1.3;
  for (let i = 0; i <= steps; i++) {
    const shift = (sign * Math.SQRT1_2 * text.width * i) / steps;
    boxes.push(rectangle(x + shift, y - shift, radius, radius));
  }
  return { x, y, angle: -45, anchor: up ? "start" : "end", boxes };
}

/**
 * Place the nearest edge outside the station symbol. For a remote name,
 * use a fine leader to make the association unambiguous.
 */
function horizontal(stop: LabelRequest, text: Lettering, direction: string, extra: number): Position {
  const dx = direction.includes("w") ? -1 : direction.includes("e") ? 1 : 0;
  const dy = direction.includes("n") ? -1 : direction.includes("s") ? 1 : 0;
  const gap = 5;
  const distance = dx && dy ? extra * Math.SQRT1_2 : extra;
  const x = stop.x + dx * (stop.rx + gap + text.width / 2 + distance);
  const y = stop.y + dy * (stop.ry + gap + text.height / 2 + distance);
  const box = rectangle(x, y, text.width / 2 + 2.5, text.height / 2 + 1.6);
  return { x, y, angle: 0, anchor: "middle", boxes: [box] };
}

/**
 * Sweep a ring of possible anchor points in a crowded junction. Attach
 * the leader to the nearest edge of the text and trim its other end to
 * the edge of the marker. A name can then use the open space between two
 * converging lines without being mistaken for a different station.
 */
function* around(stop: LabelRequest, text: Lettering, extra: number): Generator<Position> {
  const halfWidth = text.width / 2 + 2.5,
    halfHeight = text.height / 2 + 1.6;
  const reachX = stop.rx + halfWidth + 3 + extra;
  const reachY = stop.ry + halfHeight + 3 + extra;
  const steps = Math.max(20, Math.ceil((reachX + reachY) / 3));
  for (let i = 0; i < steps; i++) {
    const direction = (2 * Math.PI * i) / steps;
    const x = stop.x + Math.cos(direction) * reachX;
    const y = stop.y + Math.sin(direction) * reachY;
    const box = rectangle(x, y, halfWidth, halfHeight);
    const end: XY = [Math.min(box[2], Math.max(box[0], stop.x)), Math.min(box[3], Math.max(box[1], stop.y))];
    const dx = end[0] - stop.x,
      dy = end[1] - stop.y;
    const factor = Math.max(Math.abs(dx) / (stop.rx + 1.5), Math.abs(dy) / (stop.ry + 1.5));
    if (factor <= 1) continue;
    const start: XY = [stop.x + dx / factor, stop.y + dy / factor];
    const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (distance > stop.maxLeader) continue;
    yield { x, y, angle: 0, anchor: "middle", boxes: [box], leader: distance > 7 ? [start, end] : undefined };
  }
}

/**
 * Try ordinary cartographic alignments first, keeping a horizontal name
 * when it fits. Reserve the more expensive ring search for dense stations.
 */
function* positions(stop: LabelRequest, choices: Lettering[]) {
  const directions = new Set([...stop.preferred, ...compass]);
  for (let extra = 0; extra <= stop.maxLeader; extra += 4) {
    for (const text of choices) {
      if (extra <= 6)
        for (const direction of directions) {
          if (!direction) continue;
          const tilted = direction === "up" || direction === "down";
          if (tilted && (text.lines.length > 1 || extra)) continue;
          const position = tilted
            ? diagonal(stop, text, direction === "up")
            : horizontal(stop, text, direction, extra);
          yield { text, position };
        }
      if (extra >= 4) for (const position of around(stop, text, extra)) yield { text, position };
    }
  }
}

/**
 * One greedy layout per sheet or route trial. The caller supplies occupied
 * track rectangles and reserves the markers first. Successful calls to place
 * book the name and its leader, so caller order decides which labels survive.
 * Keep nameBoxes for fitting. A rotated name can contribute several boxes.
 */
export class LabelLayout {
  readonly booked = new Occupied();
  readonly leaders: string[] = [];
  readonly names: string[] = [];
  readonly nameBoxes: Box[] = [];

  constructor(
    private width: number,
    private height: number,
    readonly tracks: Occupied,
    readonly measure: TextWidth,
    readonly markers = new Occupied()
  ) {}

  /** For a poster, give previously blocked names first choice on the next
   * pass. Only the lettering changes. Stops and rail ink stay fixed. */
  placeAll(requests: LabelRequest[]) {
    const pressure = new Map(requests.map((stop) => [stop, 0]));
    let missing: LabelRequest[] = [];
    for (let pass = 0; pass < 32; pass++) {
      const trial = new LabelLayout(this.width, this.height, this.tracks, this.measure, this.markers);
      missing = requests.filter((stop) => !trial.place(stop));
      if (!missing.length) return trial;
      for (const stop of missing) pressure.set(stop, pressure.get(stop)! + 1);
      requests.sort((a, b) => pressure.get(b)! - pressure.get(a)!);
    }
    throw Error("No room for print labels — " + missing.map((stop) => stop.name).join(", "));
  }

  /** Badges sit on their own line. All other lettering needs clear paper. */
  clear(box: Box, onLine = false) {
    return (
      box[0] >= 1 &&
      box[1] >= 1 &&
      box[2] <= this.width - 1 &&
      box[3] <= this.height - 1 &&
      !this.booked.hits(box) &&
      !this.markers.hits(box) &&
      (onLine || !this.tracks.hits(box))
    );
  }

  /**
   * Check the exposed leader every two pixels. It may cross rail ink but must clear markers and text.
   */
  private clearLeader([start, end]: [XY, XY]) {
    const [x, y] = start;
    const dx = end[0] - x,
      dy = end[1] - y;
    const length = Math.hypot(dx, dy);
    for (let step = 2; step < length; step += 2) {
      const box = rectangle(x + (dx * step) / length, y + (dy * step) / length, 1, 1);
      if (this.booked.hits(box) || this.markers.hits(box)) return false;
    }
    return true;
  }

  /**
   * Try positions up to the caller's leader budget. Return true after
   * committing the first fit. On failure the grids and output remain
   * unchanged, so callers may retry a shorter title or smaller type.
   */
  place(stop: LabelRequest) {
    const { name, size, major, attributes } = stop;
    const weight = major ? 720 : 570;
    const choices = lettering(name, size, (text) => this.measure(text, weight, size));
    for (const { text, position } of positions(stop, choices)) {
      if (!position.boxes.every((box) => this.clear(box))) continue;
      const { x, y, angle, anchor, leader } = position;
      if (leader && !this.clearLeader(leader)) continue;
      if (leader) {
        const [, b] = leader;
        const a: XY = [stop.x, stop.y];
        this.booked.addStroke(a, b, 1.1);
        const path = "M" + a.map(round).join(",") + "L" + b.map(round).join(",");
        this.leaders.push(
          `<path ${attributes} data-label="" pointer-events="none" d="${path}" stroke="#627283" stroke-width="1.1" fill="none"/>`
        );
      }
      this.nameBoxes.push(...position.boxes);
      position.boxes.forEach((box) => this.booked.add(box));
      const words =
        text.lines.length === 1
          ? esc(name)
          : `<tspan x="0" y="${round(-size * 0.61)}">${esc(text.lines[0])} </tspan><tspan x="0" y="${round(size * 0.61)}">${esc(text.lines[1])}</tspan>`;
      this.names.push(
        `<text ${attributes} transform="translate(${round(x)} ${round(y)}) rotate(${angle})" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}">${words}</text>`
      );
      return true;
    }
    return false;
  }
}
