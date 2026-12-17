// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Build-only collision tests in sheet pixels. The grid indexes rectangles,
 * including the short pieces of a curve. It is never sent to the viewer.
 * A placement query visits only the cells that intersect the candidate
 * label, so its cost depends on local density and label size.
 */
import { intersects, type Box, type XY } from "./geo";

const CELL_SIZE = 48;

/** Convert a center and two half sizes to an axis-aligned box in sheet pixels. */
export function rectangle(x: number, y: number, halfWidth: number, halfHeight: number): Box {
  return [x - halfWidth, y - halfHeight, x + halfWidth, y + halfHeight];
}

/** A collision index for one layer on one sheet. Build a fresh instance when changing scale. */
export class Occupied {
  private cells = new Map<number, Box[]>();

  // Lettering needs a conservative clearance. Use a tighter tolerance
  // when testing whether a marker actually touches a painted curve.
  constructor(private readonly step = 3) {}

  /** Stop on the first occupied cell that actually intersects the query. */
  private visit(box: Box, check: (cell: number) => boolean) {
    const [left, top, right, bottom] = box;
    for (let column = Math.floor(left / CELL_SIZE); column <= Math.floor(right / CELL_SIZE); column++) {
      for (let row = Math.floor(top / CELL_SIZE); row <= Math.floor(bottom / CELL_SIZE); row++) {
        if (check(column * 1_000_000 + row)) return true;
      }
    }
    return false;
  }

  /** Store the box by reference in every covered cell. Treat it as immutable after insertion. */
  add(box: Box) {
    this.visit(box, (cell) => {
      const entries = this.cells.get(cell);
      if (entries) entries.push(box);
      else this.cells.set(cell, [box]);
      return false;
    });
  }

  /** Return true on the first overlapping rectangle. Merely sharing a grid cell is harmless. */
  hits(box: Box) {
    return this.visit(box, (cell) => this.cells.get(cell)?.some((other) => intersects(other, box)) ?? false);
  }

  /**
   * A long diagonal's bounding box would reserve entire city blocks.
   * Cover it with short rectangles instead. Axis-aligned runs need one box.
   */
  addStroke([x, y]: XY, [endX, endY]: XY, radius: number) {
    const dx = endX - x;
    const dy = endY - y;
    const pieces = Math.max(1, Math.ceil(Math.min(Math.abs(dx), Math.abs(dy)) / this.step));
    for (let i = 0; i < pieces; i++) {
      const t = (i + 0.5) / pieces;
      this.add(
        rectangle(
          x + t * dx,
          y + t * dy,
          radius + Math.abs(dx) / (2 * pieces),
          radius + Math.abs(dy) / (2 * pieces)
        )
      );
    }
  }
}
