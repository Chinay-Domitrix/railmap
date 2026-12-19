// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Partition a finished drawing, after all cartographic decisions. Each record
 * is an SVG string with its original position in the document as a numeric key.
 * Features touching several cells get the same key everywhere. A union of cells
 * therefore has exactly one copy of each feature, in the original paint order.
 */
export async function partition(page, source, schematic) {
  const { shell, layers, width, height, coast, borders } = await page.evaluate((source) => {
    const stage = document.querySelector("main");
    stage.innerHTML = source;
    const svg = stage.querySelector("svg");
    svg.style.display = "block";
    const { x, y, width, height } = svg.getBoundingClientRect();
    const targets = svg.querySelector("#targets");
    const rail = targets.parentElement;
    const leaders = rail.nextElementSibling;
    const markers = leaders.nextElementSibling;
    const groups = [
      ...svg.querySelectorAll("[data-context]"),
      targets.previousElementSibling,
      targets,
      leaders,
      markers,
      markers.nextElementSibling
    ];
    // Measure before changing the tree. This includes transformed glyphs,
    // transparent hit areas and the full extent of curved rail segments.
    const layers = groups.map((group) =>
      [...group.children].map((node) => {
        const rect = node.getBoundingClientRect();
        const pad = 12 + Number(node.getAttribute("stroke-width"));
        return [[rect.left - x - pad, rect.top - y - pad, rect.right - x + pad, rect.bottom - y + pad], node.outerHTML];
      })
    );
    groups.forEach((group, i) => group.replaceChildren(document.createComment(String(i))));
    const shoreline = svg.querySelector('path[fill-rule="evenodd"]');
    const coast = shoreline?.getAttribute("d");
    shoreline?.setAttribute("d", "@coast@");
    const line = svg.querySelector("[data-borders]");
    const borders = line?.getAttribute("d");
    line?.setAttribute("d", "@borders@");
    svg.removeAttribute("style");
    const shell = svg.outerHTML;
    stage.replaceChildren();
    return { shell, layers, width, height, coast, borders };
  }, source);
  // Cap the grid for very large regions. Diagram cells are denser and
  // contain no detailed shoreline, so smaller files work well there.
  const size = Math.max(schematic ? 768 : 1280, 128 * Math.ceil(Math.max(width, height) / (40 * 128)));
  const columns = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const cells = new Map();
  const shared = {};
  let order = 0;
  const column = (x) => Math.max(0, Math.min(columns - 1, Math.floor(x / size)));
  const row = (y) => Math.max(0, Math.min(rows - 1, Math.floor(y / size)));
  const cell = (x, y) => row(y) * columns + column(x);
  function add(index, key, text, group) {
    if (!cells.has(index)) cells.set(index, {});
    const groups = cells.get(index);
    (groups[group] ??= {})[key] = text;
  }
  function feature([left, top, right, bottom], markup) {
    // Group features with the same coarse bounds. A phone can fetch
    // one cell yet skip parsing its off-screen rails and stops as XML.
    const group = [left, top, right, bottom].map((v) => Math.floor(v / 256)).join(",");
    const key = order++;
    for (let y = row(top); y <= row(bottom); y++) {
      for (let x = column(left); x <= column(right); x++) add(y * columns + x, key, markup, group);
    }
  }
  const fixed = (text) => {
    shared[order++] = text;
  };
  const optional = (index, text, chord) => {
    if (chord) shared[order] = chord;
    add(index, order++, text, "coast");
  };
  // The shell retains masks, the small diagram paper and all parent groups.
  // Only geographic detail levels without the second blurred copy are tiled.
  for (const piece of shell.split(/(<!--\d+-->|@coast@|@borders@)/)) {
    if (piece === "@coast@") splitCoast(coast, cell, fixed, optional);
    else if (piece === "@borders@") splitBorders(borders, feature);
    else if (piece.startsWith("<!--")) {
      for (const [box, markup] of layers[Number(piece.slice(4, -3))]) feature(box, markup);
    } else fixed(piece);
  }
  const occupancy = Array.from({ length: rows * columns }, (_, i) => Number(cells.has(i))).join("");
  return { grid: { size, columns, occupancy }, shared, cells };
}

/**
 * A shoreline ring uses a move followed by relative segments in tenths of
 * a pixel. Keep every segment crossing a cell edge verbatim. Inside an unseen
 * cell replace each run by the exact displacement between its endpoints.
 * A rectangle is convex, so this chord cannot change the fill anywhere outside
 * that cell. Restoring the run gives the original vertices with no clipping,
 * artificial edges, or antialiasing seams, even for holes inside islands.
 */
function splitCoast(path, cell, fixed, optional) {
  for (const ring of path.split("M").slice(1)) {
    const [move, trace] = ring.slice(0, -1).split("l");
    const [x, y] = move.split(" ").map(Number);
    const steps = trace.split(" ").map(Number);
    const at = (a, b) => cell(a / 10, b / 10);
    const start = at(x, y);
    let u = x,
      v = y;
    const runs = [];
    for (let i = 0; i < steps.length; i += 2) {
      const dx = steps[i],
        dy = steps[i + 1];
      const index = at(u, v);
      u += dx;
      v += dy;
      const owner = index === at(u, v) ? index : -1;
      if (runs.at(-1)?.owner !== owner) runs.push({ owner, dx: 0, dy: 0, points: [] });
      const run = runs.at(-1);
      run.dx += dx;
      run.dy += dy;
      run.points.push(dx, dy);
    }
    if (runs.length === 1 && runs[0].owner === start) {
      optional(start, "M" + ring);
      continue;
    }
    fixed("M" + move);
    for (const { owner, dx, dy, points } of runs) {
      const detail = "l" + points.join(" ");
      if (owner === -1 || points.length === 2) fixed(detail);
      else optional(owner, detail, "l" + dx + " " + dy);
    }
    fixed("Z");
  }
}

/** Keep complete dashed subpaths so the dash phase is unchanged at a seam. */
function splitBorders(path, feature) {
  for (const part of path.split("M").slice(1)) {
    const points = part.split("L").map((pair) => pair.split(",").map(Number));
    const xs = points.map(([x]) => x),
      ys = points.map(([, y]) => y);
    feature([Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2], "M" + part);
  }
}
