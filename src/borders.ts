// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { screen, simplify, type Camera, type Path } from "./geo";

/** The broken gray stroke distinguishes a jurisdiction line from continuous rail and water edges. */
export const borderInk = "#738798";
export const borderDashes = "7 4 1 4";

/** Share the same stroke between map sheets and the exported legend. */
export function borderSymbol(d: string) {
  return `<path data-borders="" d="${d}" fill="none" stroke="${borderInk}" stroke-width="1.5" stroke-dasharray="${borderDashes}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`;
}

/**
 * Render all state lines as one compound path in native sheet pixels. Project
 * before simplifying so the error stays below half a pixel at every scale.
 * Leave the subpaths open to avoid drawing a chord between boundary crossings.
 */
export function stateBorders(camera: Camera, lines: Path[]) {
  const paths = lines.map((line) => {
    const pixels = line.map((point) => screen(camera, point));
    const trace = simplify(pixels, 0.35).map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`);
    return "M" + trace.join("L");
  });
  return paths.length ? borderSymbol(paths.join("")) : "";
}
