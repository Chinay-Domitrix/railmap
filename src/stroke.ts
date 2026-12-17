// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Write SVG path commands and reserve the same geometry for text layout.
 * Using the unrounded centerline here would miss the inside of curves, the
 * edges of shared tracks and the actual joins between adjacent corridors.
 */
import type { XY } from "./geo";
import type { Occupied } from "./layout-grid";

const format = ([x, y]: XY) => Math.round(x * 100) / 100 + "," + Math.round(y * 100) / 100;
const mix = (a: XY, b: XY, t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** A single SVG subpath. Each segment also reserves a radius in every supplied collision index. */
export class Stroke {
  private point: XY;
  path: string;
  constructor(
    start: XY,
    private indexes: Occupied[],
    private radius: number
  ) {
    this.point = start;
    this.path = "M" + format(start);
  }

  private reserve(end: XY) {
    for (const index of this.indexes) index.addStroke(this.point, end, this.radius);
    this.point = end;
  }

  /** Advance from the current point to an absolute endpoint in native sheet pixels. */
  line(end: XY) {
    this.path += "L" + format(end);
    this.reserve(end);
  }

  /**
   * Append a quadratic curve, or a cubic when second is supplied. The
   * argument order keeps the endpoint second in both cases. Subdivide
   * using de Casteljau interpolation only for the collision grid. The
   * exported SVG retains the exact Bézier command.
   */
  curve(first: XY, end: XY, second?: XY) {
    const start = this.point;
    this.path += second
      ? "C" + format(first) + " " + format(second) + " " + format(end)
      : "Q" + format(first) + " " + format(end);
    const segments = Math.max(4, Math.ceil(Math.hypot(start[0] - end[0], start[1] - end[1]) / 4));
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const left = mix(start, first, t);
      const middle = mix(first, second ?? end, t);
      const a = mix(left, middle, t);
      this.reserve(second ? mix(a, mix(middle, mix(second, end, t), t), t) : a);
    }
  }
}
