// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Write the interactive subset separately from the full reference sheets.
 * Every resource in a region uses one digest. An open document can only
 * request files from the release that supplied its station and service IDs.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { partition } from "./tiles.mjs";

export class Atlas {
  files = new Map();

  constructor(id) {
    this.id = id;
  }

  async drawing(page, mode, level, svg, meta) {
    const id = [this.id, mode, level].join("-");
    // A large viewport sees most of the overview. Its single precompiled
    // SVG also carries the blurred surround, which uses a second coastline.
    if (level < 2700 || svg.length < 60000) {
      this.files.set(id + ".svg", svg);
      return;
    }
    const { grid, shared, cells } = await partition(page, svg, mode === "schematic");
    (meta.tiles ??= {})[level] = grid;
    const save = (part, records) => {
      const name = id + "-" + part;
      this.files.set(name + ".json", JSON.stringify({ name, records }));
    };
    save("base", shared);
    for (const [part, records] of cells) save(part, records);
  }

  /** The search index has one station list. Coordinates and fitted route
   * extents are cheap to keep for both cameras. The large short-turn frames
   * belong to the optional service window, alongside the hourly profiles. */
  compact(index) {
    const { schematic, geographic, timetable } = structuredClone(index);
    const projections = { geographic, schematic };
    const schedule = { timetable };
    for (const [mode, meta] of Object.entries(projections)) {
      if (!meta) continue;
      schedule[mode] = meta.rail.routes.map((route) => {
        const variants = route.variants;
        delete route.variants;
        return variants;
      });
    }
    if (timetable) this.files.set(this.id + "-hours.json", JSON.stringify(schedule));
    const shared = geographic.rail;
    const rail = {
      ...shared,
      stations: shared.stations.map(({ name, routes }) => ({ name, routes })),
      routes: shared.routes.map(({ paths, margins, ...rest }) => rest)
    };
    for (const meta of Object.values(projections)) {
      if (meta)
        meta.rail = {
          stations: meta.rail.stations.map((s) => s.xy),
          routes: meta.rail.routes.map(({ paths, margins }) => [paths, margins])
        };
    }
    return { ...index, ...projections, rail, timetable: undefined };
  }

  async publish(index, entry) {
    this.files.set(this.id + "-index.json", JSON.stringify(this.compact(index)));
    // Include optional service sprites and both preview palettes. Full
    // network downloads and directory thumbnails are independent documents.
    for (const file of (await readdir("dist/zones")).sort()) {
      if (file.startsWith(this.id + "-") && (file.includes("-line-") || file.endsWith(".webp"))) {
        this.files.set(file, await readFile("dist/zones/" + file));
      }
    }
    const hash = createHash("sha256");
    for (const [file, body] of this.files) hash.update(file).update(createHash("sha256").update(body).digest());
    entry.revision = hash.digest("hex").slice(0, 24);
    const folder = "dist/atlas/" + entry.revision + "/zones/";
    await mkdir(folder, { recursive: true });
    for (const [file, body] of this.files) await writeFile(folder + file, body);
  }
}
