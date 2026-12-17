// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Runtime half of the static sheet contract. The catalog supplies camera
 * extents, stable station IDs and searchable service records. The SVG supplies
 * the drawing and hit targets. Never run the layout compiler during a gesture.
 */
import {
  screen,
  type Camera,
  type Rail,
  type Box,
  type XY,
  type Annotations,
  type Zone,
  type View,
  type ZoneData
} from "./geo";

/**
 * One projection of the compiled atlas. levels is ascending in pixels per
 * world unit. fitting holds the measured bounds at each level, while limit
 * restricts the camera center. extent includes extra sheet space for labels.
 */
type Projection = {
  levels: number[];
  fitting: Record<number, Box>;
  rail: Rail;
  limit: Box;
  center: XY;
  extent: XY;
  focus?: XY;
};

/** The zone index written by generate.tsx and completed by measure.mjs before publication. */
export type Catalog = {
  source: string;
  labels: Annotations;
  schematic?: Projection;
  geographic: Projection;
};

/**
 * Bind one projection to its asset prefix and search lookups. The catalog
 * already uses world coordinates. Projecting it again would shift every pin.
 */
export class Sheet {
  readonly data: ZoneData;
  readonly projection: Projection;
  readonly prefix: string;
  // Keep the two most recent native levels and the active line per projection.
  // Detached SVGs retain their layout and filter state without duplicating IDs
  // in the document. Changing zones releases the whole cache with this Sheet.
  private readonly drawings = new Map<string, SVGSVGElement>();
  private warming?: { id: string; ready: Promise<SVGSVGElement> };
  service?: { id: string; levels: Record<number, string> };
  constructor(
    zone: Zone,
    readonly catalog: Catalog,
    mode: "schematic" | "geographic"
  ) {
    this.projection = catalog[mode]!;
    if (!this.projection.levels.length) throw new Error("The projection has no map sheets");
    this.prefix = zone.id + "-" + mode + "-";
    const { rail } = this.projection;
    this.data = {
      zone,
      rail,
      coast: [],
      labels: catalog.labels,
      schematic: mode === "schematic",
      networks: new Map(rail.networks.map((n) => [n.id, n])),
      routes: new Map(rail.routes.map((r) => [r.id, r]))
    };
  }
  /** Match the geometric midpoints used by the camera's fit calculation. */
  drawingId(scale: number) {
    const levels = this.projection.levels;
    const level = levels.reduce((a, b) => (Math.abs(Math.log(scale / a)) < Math.abs(Math.log(scale / b)) ? a : b));
    return this.prefix + level;
  }

  remember(svg: SVGSVGElement) {
    const id = svg.dataset.sheet!;
    this.drawings.delete(id);
    this.drawings.set(id, svg);
    if (this.drawings.size > 2) this.drawings.delete(this.drawings.keys().next().value!);
  }

  cached(id: string) {
    return this.drawings.get(id);
  }

  /** Prepare one alternate landing view at low priority. A rapid first switch
   * joins the request. A failed speculative fetch never replaces the live map
   * or prevents a normal foreground retry. */
  async prepare(scale: number) {
    const id = this.drawingId(scale);
    const ready = readDrawing(id, { priority: "low" });
    this.warming = { id, ready };
    try {
      this.remember(await ready);
    } catch {
      // The foreground loader owns error reporting and retry.
    } finally {
      this.warming = undefined;
    }
  }

  load(id: string, signal: AbortSignal) {
    return this.warming?.id === id ? this.warming.ready : readDrawing(id, { signal });
  }

  /**
   * Recreate the compiler's native SVG dimensions, including the upward
   * rounding of fractional sizes. The live viewport has its own width and height.
   */
  dimensions(scale: number): Camera {
    const { center, extent } = this.projection;
    return { center, scale, width: Math.ceil(extent[0] * scale), height: Math.ceil(extent[1] * scale) };
  }
}
const svgNS = "http://www.w3.org/2000/svg";

async function asset(id: string, options: RequestInit) {
  const response = await fetch("/zones/" + id + ".svg", options);
  if (!response.ok) throw Error("Map unavailable");
  return response.text();
}

/** Validate the native level before caching a response, including speculative loads. */
async function readDrawing(id: string, options: RequestInit) {
  const staging = document.createElement("template");
  staging.innerHTML = await asset(id, options);
  const svg = staging.content.querySelector("svg");
  if (svg?.dataset.sheet !== id) throw Error("Unexpected sheet");
  return svg;
}

/**
 * Read the flat sequence of symbols emitted by generate.tsx in level order.
 * Keep unused levels as text to avoid building a second DOM with thousands
 * of invisible markers. Reject missing levels before caching the sprite.
 */
function serviceLayers(sprite: string, levels: number[]) {
  const layers: Record<number, string> = {};
  let offset = 0;
  for (const level of levels) {
    const tag = `<symbol id="level-${level}">`;
    const start = sprite.indexOf(tag, offset);
    const end = sprite.indexOf("</symbol>", start);
    if (start < 0 || end < 0) throw Error("Missing service layer");
    layers[level] = sprite.slice(start + tag.length, end);
    offset = end + "</symbol>".length;
  }
  return layers;
}

/**
 * Update the active SVG in place. The base sheet stays usable while the
 * foreground is loading. Only dim it and hide its station labels when the
 * matching service artwork is available. Rebuild the pin or highlight last
 * so a station hidden by the overview can still be selected by search.
 */
function applyFilters(root: SVGSVGElement, sheet: Sheet, level: number, view: View, foreground?: string) {
  const { visible, showNames, selected } = view;
  const highlight = foreground ? view.highlight : undefined;
  const key = [[...visible].join(","), showNames, selected, highlight].join("|");
  if (root.dataset.filters === key) return;
  const first = !root.dataset.filters;
  root.dataset.filters = key;
  root.querySelector("#selection")?.remove();
  root.querySelector("#pin")?.remove();
  const { networks, rail } = sheet.data;
  const target = root.querySelector("#targets")!;
  if (!(first && visible.size === networks.size && showNames && !highlight)) {
    for (const node of root.querySelectorAll<SVGElement>("[data-net]")) {
      const { st, net } = node.dataset;
      const hide =
        !net!.split(" ").some((n) => visible.has(n)) ||
        (!showNames && (node.tagName === "text" || node.hasAttribute("data-label"))) ||
        (highlight && st !== undefined);
      if (hide) node.setAttribute("display", "none");
      else node.removeAttribute("display");
    }
  }
  target.previousElementSibling!.setAttribute("opacity", highlight ? ".14" : "1");
  for (const node of root.querySelectorAll("[data-context]")) {
    if (highlight) node.setAttribute("display", "none");
    else node.removeAttribute("display");
  }
  if (highlight && foreground) {
    const group = document.createElementNS(svgNS, "g");
    group.id = "selection";
    group.dataset.service = highlight;
    group.innerHTML = foreground;
    if (!showNames)
      for (const caption of group.querySelectorAll("[data-caption]")) {
        caption.setAttribute("display", "none");
      }
    root.append(group);
  }
  if (selected !== undefined) {
    const [x, y] = screen(sheet.dimensions(level), rail.stations[selected].xy);
    const pin = document.createElementNS(svgNS, "g");
    pin.id = "pin";
    pin.setAttribute("transform", "translate(" + x + " " + y + ")");
    pin.setAttribute("pointer-events", "none");
    pin.innerHTML =
      '<circle r="13" fill="white" stroke="white" stroke-width="6"/><circle r="13" fill="white" stroke="#2268d8" stroke-width="4"/><circle r="5" fill="#142238"/>';
    target.parentElement!.after(pin);
  }
}

/**
 * Own the visible sheet and one cancellable foreground load.
 * Zone catalog changes are handled separately by changeZone in main.ts.
 */
export class Viewer {
  private pending?: { id: string; abort: AbortController; done: Promise<void> };
  constructor(
    private map: HTMLElement,
    private loading: HTMLElement
  ) {}

  /** Wait for the current sheet and service request before a current-view export reads the DOM. */
  async ready() {
    await this.pending?.done;
  }
  /**
   * Move the existing sheet immediately, then load missing artwork as needed.
   * The closest native scale minimizes the ratio between camera and sheet
   * scales in either direction. frameArtwork uses the same transition points.
   * Requests are keyed by sheet and service, allowing a pan to reuse an
   * in-flight download. Movement alone must never trigger a new layout.
   */
  update(sheet: Sheet, cam: Camera, view: View) {
    const id = sheet.drawingId(cam.scale);
    const serviceId = view.highlight ? sheet.prefix + "line-" + view.highlight : "";
    const request = id + ":" + serviceId;
    const root = this.map.querySelector("svg");
    const sameMode = root?.dataset.sheet?.startsWith(sheet.prefix);
    // While zooming, the mounted sheet can differ from the requested one.
    // Transform the viewport using the mounted sheet's native pixel scale.
    const place = (svg: SVGSVGElement) => {
      const current = Number(svg.dataset.sheet!.slice(sheet.prefix.length));
      const [cx, cy] = screen(sheet.dimensions(current), cam.center);
      const width = (cam.width * current) / cam.scale,
        height = (cam.height * current) / cam.scale;
      svg.setAttribute("viewBox", [cx - width / 2, cy - height / 2, width, height].join(" "));
      if (svg.getAttribute("width") !== String(cam.width)) svg.setAttribute("width", String(cam.width));
      if (svg.getAttribute("height") !== String(cam.height)) svg.setAttribute("height", String(cam.height));
      applyFilters(
        svg,
        sheet,
        current,
        view,
        sheet.service?.id === serviceId ? sheet.service.levels[current] : undefined
      );
    };
    if (sameMode) place(root!);
    if (this.pending?.id === request) return;
    this.pending?.abort.abort();
    this.pending = undefined;
    const cached = sheet.cached(id);
    const needService = serviceId && sheet.service?.id !== serviceId;
    this.loading.hidden = !!sameMode || !!cached;

    // A warm switch is synchronous. Reapply the current filters and camera,
    // then move the actual node back into the viewport without parsing XML.
    const display = (svg: SVGSVGElement) => {
      place(svg);
      sheet.remember(svg);
      if (svg !== root) this.map.replaceChildren(svg);
      this.loading.hidden = true;
    };
    if (cached && !needService) {
      if (cached !== root) display(cached);
      return;
    }
    const abort = new AbortController();
    const done = (async () => {
      // A short delay avoids downloading each intermediate level during a pinch.
      if (sameMode && !cached) await new Promise((resolve) => setTimeout(resolve, 110));
      if (abort.signal.aborted) return;
      try {
        const [svg, detail] = await Promise.all([
          cached ?? sheet.load(id, abort.signal),
          needService ? asset(serviceId, { signal: abort.signal }) : undefined
        ]);
        // A background download may have finished after a newer selection.
        if (abort.signal.aborted) return;
        if (detail !== undefined)
          sheet.service = { id: serviceId, levels: serviceLayers(detail, sheet.projection.levels) };
        display(svg);
      } catch (e) {
        if (!abort.signal.aborted) {
          this.loading.textContent = "Could not load this view. Move the map to retry.";
          this.loading.hidden = false;
          console.error(e);
        }
      } finally {
        if (!abort.signal.aborted) this.pending = undefined;
      }
    })();
    this.pending = { id: request, abort, done };
  }
}
