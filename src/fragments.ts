// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Sparse native-pixel grids. The compiler assigns every complete feature a
 * paint position before partitioning. Only the settled camera chooses cells. */
import { screen, type Box, type Camera } from "./geo";
import { readAsset } from "./assets";
import { zoneAsset } from "./preview";

export type Grid = { size: number; columns: number; occupancy: string };
export type WindowPlan = {
  key: string;
  cells: number[];
  /** Feature buckets used to assemble this drawing. */
  bounds: Box;
  /** Guaranteed coverage in native pixels, before rounding to cells or buckets. */
  coverage: Box;
};
type Records = Record<number, string>;
type Groups = Record<string, Records>;
type Part = { bytes: number; records: Records | Groups };
type Transfer = { response: Promise<Part>; controller: AbortController; owner?: AbortSignal | null };

/** Fragment keys are paint positions or bounding boxes. Reject malformed
 * groups before merging them. XML parsing and SVG sanitization happen on
 * every assembly, including cache hits, before anything enters the document. */
function isRecords(records: Records) {
  // Object.entries also accepts strings and arrays. Neither represents a
  // compiler-issued map from paint positions to complete pieces of markup.
  if (typeof records !== "object" || Array.isArray(records)) return false;
  const entries = Object.entries(records);
  return entries.length > 0 && entries.every(([key, value]) => /^\d+$/.test(key) && typeof value === "string");
}

function validPart(name: string, data: { name: string; records: Records | Groups }) {
  if (data.name !== name || !Object.keys(data.records).length) return false;
  if (name.endsWith("-base")) return isRecords(data.records as Records);
  return Object.entries(data.records as Groups).every(
    ([key, records]) => (key === "coast" || /^-?\d+,-?\d+,-?\d+,-?\d+$/.test(key)) && isRecords(records)
  );
}

/**
 * Spend the existing margin before building another SVG. Two nearby cameras
 * can have different rounded bucket keys while the first drawing still
 * covers the entire second viewport. Keep the original coverage until we
 * actually assemble a new window, so successive pans cannot drift past it.
 */
export function visibleWindow(
  id: string,
  grid: Grid,
  native: Camera,
  camera: Camera,
  current?: WindowPlan
): WindowPlan {
  const [x, y] = screen(native, camera.center);
  const ratio = native.scale / camera.scale;
  const halfWidth = (camera.width / 2) * ratio;
  const halfHeight = (camera.height / 2) * ratio;
  if (current) {
    const [left, top, right, bottom] = current.coverage;
    if (x - halfWidth >= left && y - halfHeight >= top && x + halfWidth <= right && y + halfHeight <= bottom)
      return current;
  }
  const dx = halfWidth + 192 * ratio;
  const dy = halfHeight + 192 * ratio;
  const { size, columns, occupancy } = grid;
  const coverage: Box = [x - dx, y - dy, x + dx, y + dy];
  const bounds = coverage.map((n) => Math.floor(n / 256)) as Box;
  const cells = [];
  for (
    let j = Math.max(0, Math.floor((y - dy) / size));
    j <= Math.min(Math.floor((y + dy) / size), occupancy.length / columns - 1);
    j++
  ) {
    for (
      let i = Math.max(0, Math.floor((x - dx) / size));
      i <= Math.min(Math.floor((x + dx) / size), columns - 1);
      i++
    ) {
      const index = j * columns + i;
      if (occupancy[index] === "1") cells.push(index);
    }
  }
  return { key: id + "@" + bounds.join(",") + "@" + cells.join(","), cells, bounds, coverage };
}

/** Overlapping cells repeat whole features. Numeric property enumeration
 * restores the global paint order and replaces each hidden coast chord with
 * its original run of vertices. The result still goes through parseMapSvg. */
export function assemble(base: Records, tiles: Groups[], [left, top, right, bottom]: Box) {
  const records = Object.assign(Object.create(null), base);
  for (const groups of tiles) {
    for (const [key, features] of Object.entries(groups)) {
      if (key !== "coast") {
        const [x, y, u, v] = key.split(",").map(Number);
        if (u < left || v < top || x > right || y > bottom) continue;
      }
      Object.assign(records, features);
    }
  }
  return Object.values(records).join("");
}

/**
 * Keep reusable strings, not a second DOM for each tile. The browser's HTTP
 * cache holds immutable responses beyond this small working set. Only cache
 * complete deliveries; an interrupted camera must be able to retry at once.
 */
export class Fragments {
  private readonly recent = new Map<string, Part>();
  private readonly loading = new Map<string, Transfer>();
  private used = 0;
  constructor(private readonly budget: number) {}

  private forget(name: string) {
    this.used -= this.recent.get(name)?.bytes ?? 0;
    this.recent.delete(name);
  }

  private async download(name: string, options: RequestInit): Promise<Part> {
    const part = await readAsset(
      zoneAsset(name + ".json"),
      async (response) => {
        const bytes = await response.arrayBuffer();
        const value = JSON.parse(new TextDecoder().decode(bytes));
        if (!validPart(name, value)) throw Error("Unexpected map fragment");
        return { bytes: bytes.byteLength, records: value.records };
      },
      options
    );
    options.signal!.throwIfAborted();
    this.recent.set(name, part);
    this.used += part.bytes;
    while (this.used > this.budget) this.forget(this.recent.keys().next().value!);
    return part;
  }

  private async read(name: string, options: RequestInit) {
    const hit = this.recent.get(name);
    if (hit) {
      this.recent.delete(name);
      this.recent.set(name, hit);
      return hit.records;
    }
    let transfer = this.loading.get(name);
    if (!transfer) {
      const controller = new AbortController();
      const response = this.download(name, { ...options, signal: controller.signal }).finally(() => {
        if (!controller.signal.aborted) this.loading.delete(name);
      });
      transfer = { controller, response };
      this.loading.set(name, transfer);
    }
    transfer.owner = options.signal;
    return (await transfer.response).records;
  }

  /** A resize can cancel one window and request its neighbor in the same
   * turn. Let the new window claim shared reads before aborting the rest. */
  private cancel(names: string[], owner: AbortSignal) {
    for (const name of names) {
      const part = this.loading.get(name);
      if (part?.owner === owner) {
        this.loading.delete(name);
        part.controller.abort();
      }
    }
  }

  async drawing<T>(id: string, plan: WindowPlan, options: RequestInit, decode: (source: string) => Promise<T>) {
    const names = [id + "-base", ...plan.cells.map((cell) => id + "-" + cell)];
    const { signal } = options;
    signal?.addEventListener("abort", () => queueMicrotask(() => this.cancel(names, signal)), { once: true });
    const [base, ...tiles] = await Promise.all(names.map((name) => this.read(name, options)));
    signal?.throwIfAborted();
    try {
      return await decode(assemble(base as Records, tiles as Groups[], plan.bounds));
    } catch (error) {
      // Canceling an obsolete parse says nothing about the cached records.
      signal?.throwIfAborted();
      // A syntactically valid JSON response can contain truncated SVG. Do
      // not reuse any suspect fragments on the user's next attempt.
      for (const name of names) this.forget(name);
      throw error;
    }
  }
}
