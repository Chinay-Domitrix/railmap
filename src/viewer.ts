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
import { parseMapSvg } from "./map-svg";

/**
 * One projection of the compiled atlas. levels is ascending in pixels per
 * world unit. fitting holds the measured bounds at each level, while limit
 * restricts the camera center. extent includes extra sheet space for labels.
 */
type Projection = {
  posterSize: XY;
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
  drawings?: Record<string, string>;
  labels: Annotations;
  schematic?: Projection;
  geographic: Projection;
};

/** Use the same geometric midpoint before and after a zone catalog arrives. */
export function nearestLevel(levels: number[], scale: number) {
  return levels.reduce((a, b) => (Math.abs(Math.log(scale / a)) < Math.abs(Math.log(scale / b)) ? a : b), levels[0]);
}

/**
 * Bind one projection to its asset prefix and search lookups. The catalog
 * already uses world coordinates. Projecting it again would shift every pin.
 */
export class Sheet {
  readonly data: ZoneData;
  readonly projection: Projection;
  readonly prefix: string;
  // Keep the last two native levels and one service per projection. Only the
  // current level has a live rendering surface. Zooming reuses the other SVG.
  private readonly drawings = new Map<string, SVGSVGElement>();
  private readonly preparing = new Map<string, Promise<SVGSVGElement>>();
  service?: { id: string; levels: Record<number, SVGSymbolElement> };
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
    return this.prefix + nearestLevel(this.projection.levels, scale);
  }

  /** Commit only a result that still matches the requested camera and selection. */
  remember(svg: SVGSVGElement, service = this.service) {
    this.service = service;
    const id = svg.dataset.sheet!;
    this.drawings.delete(id);
    this.drawings.set(id, svg);
    if (this.drawings.size > 2) this.drawings.delete(this.drawings.keys().next().value!);
  }

  cached(id: string) {
    return this.drawings.get(id);
  }

  /** Share speculative downloads with a click arriving mid-request. Only a
   * foreground-only fetch is tied to the gesture that started it. */
  private load(id: string, read: typeof asset, signal?: AbortSignal) {
    const pending = this.preparing.get(id);
    if (pending) return pending;
    const options: RequestInit = signal ? { signal } : { priority: "low" };
    const ready = read(id, options);
    if (signal) return ready;
    this.preparing.set(id, ready);
    return ready.finally(() => this.preparing.delete(id));
  }

  /** A line overlay uses an independent sprite containing every zoom level. */
  serviceId(view: View) {
    return view.highlight ? this.prefix + "line-" + view.highlight : "";
  }

  async artwork(id: string, serviceId: string, signal?: AbortSignal) {
    const [svg, detail] = await Promise.all([
      this.cached(id) ?? this.load(id, this.readDrawing, signal),
      serviceId && this.service?.id !== serviceId ? this.load(serviceId, asset, signal) : undefined
    ]);
    return {
      svg,
      service: detail ? { id: serviceId, levels: serviceLayers(detail, this.projection.levels) } : undefined
    };
  }

  /** A press may start the transfer before the catalog is available. Use
   * the same validation for that response and for ordinary level changes. */
  async decodeDrawing(id: string, bytes: ArrayBuffer) {
    const svg = await parseMapSvg(bytes, this.catalog.drawings?.[id]);
    if (svg.dataset.sheet !== id) throw Error("Unexpected sheet");
    return svg;
  }

  private readonly readDrawing = async (id: string, options: RequestInit) =>
    this.decodeDrawing(id, await downloadDrawing(id, options));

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

export async function downloadDrawing(id: string, options: RequestInit) {
  const response = await fetch("/zones/" + id + ".svg", options);
  if (!response.ok) throw Error("Map unavailable");
  return response.arrayBuffer();
}

async function asset(id: string, options: RequestInit) {
  return parseMapSvg(await downloadDrawing(id, options));
}

/**
 * Keep one sanitized sprite per projection. Resolve every native level
 * before replacing the active service so a truncated sprite cannot be cached.
 */
function serviceLayers(sprite: SVGSVGElement, levels: number[]) {
  const layers: Record<number, SVGSymbolElement> = {};
  for (const level of levels) {
    const symbol = sprite.querySelector<SVGSymbolElement>(`:scope > symbol#level-${level}`);
    if (!symbol) throw Error("Missing service layer");
    layers[level] = symbol;
  }
  return layers;
}

/**
 * Update the active SVG in place. The base sheet stays usable while the
 * foreground is loading. Only dim it and hide its station labels when the
 * matching service artwork is available. Rebuild the pin or highlight last
 * so a station hidden by the overview can still be selected by search.
 */
function applyFilters(root: SVGSVGElement, sheet: Sheet, level: number, view: View, foreground?: SVGSymbolElement) {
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
    // Caption visibility is per view. Leave the cached symbol untouched.
    for (const child of foreground.children) group.append(child.cloneNode(true));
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

/** Place the camera and filter the map before exposing it to the user. */
function place(svg: SVGSVGElement, sheet: Sheet, cam: Camera, view: View, serviceId: string) {
  const current = Number(svg.dataset.sheet!.slice(sheet.prefix.length));
  const [cx, cy] = screen(sheet.dimensions(current), cam.center);
  const width = (cam.width * current) / cam.scale,
    height = (cam.height * current) / cam.scale;
  const box = [cx - width / 2, cy - height / 2, width, height].join(" ");
  if (svg.getAttribute("viewBox") !== box) svg.setAttribute("viewBox", box);
  if (svg.getAttribute("width") !== String(cam.width)) svg.setAttribute("width", String(cam.width));
  if (svg.getAttribute("height") !== String(cam.height)) svg.setAttribute("height", String(cam.height));
  applyFilters(svg, sheet, current, view, sheet.service?.id === serviceId ? sheet.service.levels[current] : undefined);
}

/**
 * SVG paint URLs resolve across the whole document. The first surface owns
 * the original names. Scope every other drawing once, before insertion.
 * Rewriting clip paths on each switch would invalidate the rasterized map.
 */
function scopePaint(svg: SVGSVGElement) {
  const prefix = svg.dataset.sheet + "-";
  for (const node of svg.querySelectorAll("[id]:not(#targets,#pin,#selection)")) node.id = prefix + node.id;
  for (const name of ["clip-path", "filter", "mask"]) {
    for (const node of svg.querySelectorAll("[" + name + "]")) {
      const url = node.getAttribute(name)!;
      node.setAttribute(name, url.replaceAll("url(#", "url(#" + prefix));
    }
  }
}

/** Only the foreground exposes the interaction IDs used by export and picking. */
function park(svg: SVGSVGElement) {
  for (const node of svg.querySelectorAll<SVGElement>("#targets,#pin,#selection")) {
    node.dataset.parked = node.id;
    node.removeAttribute("id");
  }
}

function restore(svg: SVGSVGElement) {
  for (const node of svg.querySelectorAll<SVGElement>("[data-parked]")) {
    node.id = node.dataset.parked!;
    delete node.dataset.parked;
  }
}

/** One full-size surface per prepared projection. Keep surfaces mounted
 * behind the opaque active map so a switch needs no SVG layout or paint. */
export class Viewer {
  private pending?: { id: string; abort: AbortController; done: Promise<void> };
  private readonly layers = new Map<Sheet, HTMLElement>();
  private readonly scoped = new WeakSet<SVGSVGElement>();
  private readonly forecasts = new Map<Sheet, symbol>();

  constructor(
    public active: HTMLElement,
    private readonly loading: HTMLElement
  ) {
    // The inline drawing owns unprefixed IDs for the lifetime of this layer.
    active.dataset.original = "";
  }

  /** Release the old city's composited surfaces as well as its JS references. */
  retain(zones: Set<Zone>) {
    // Switching cities resets the camera and filters. Keep shared downloads,
    // but never apply the old city's predicted selection after the switch.
    this.forecasts.clear();
    for (const [sheet, layer] of this.layers) {
      if (layer !== this.active && !zones.has(sheet.data.zone)) {
        layer.remove();
        this.layers.delete(sheet);
      }
    }
  }

  /** A background fetch can finish after a new camera or projection wins. */
  async prepare(sheet: Sheet, cam: Camera, view: View) {
    const id = sheet.drawingId(cam.scale);
    const serviceId = sheet.serviceId(view);
    const ticket = Symbol();
    this.forecasts.set(sheet, ticket);
    const { svg, service } = await sheet.artwork(id, serviceId);
    if (this.forecasts.get(sheet) !== ticket || this.layers.get(sheet) === this.active) return;
    sheet.remember(svg, service);
    const layer = this.layerFor(sheet);
    restore(svg);
    place(svg, sheet, cam, view, serviceId);
    park(svg);
    this.mount(layer, svg);
  }

  private layerFor(sheet: Sheet) {
    let layer = this.layers.get(sheet);
    if (!layer) {
      layer = document.createElement("div");
      layer.setAttribute("aria-hidden", "true");
      this.active.after(layer);
      this.layers.set(sheet, layer);
    }
    return layer;
  }

  private mount(layer: HTMLElement, svg: SVGSVGElement) {
    if (svg.parentElement === layer) return;
    if (!layer.hasAttribute("data-original") && !this.scoped.has(svg)) {
      scopePaint(svg);
      this.scoped.add(svg);
    }
    layer.replaceChildren(svg);
  }

  private show(sheet: Sheet, svg: SVGSVGElement) {
    const previous = this.active.querySelector("svg");
    if (!previous) this.layers.set(sheet, this.active);
    const layer = this.layerFor(sheet);
    if (layer !== this.active) {
      park(previous!);
      this.active.removeAttribute("id");
      this.active.setAttribute("aria-hidden", "true");
      this.active = layer;
      layer.id = "map";
      layer.removeAttribute("aria-hidden");
      layer.dataset.ready = "true";
    }
    restore(svg);
    this.mount(layer, svg);
  }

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
    const serviceId = sheet.serviceId(view);
    // A foreground gesture takes ownership of this sheet, even if it
    // shares the pending network request with an older background camera.
    this.forecasts.delete(sheet);
    const request = id + ":" + serviceId;
    const root = this.active.querySelector("svg");
    const sameMode = root?.dataset.sheet?.startsWith(sheet.prefix);
    // While zooming, the mounted sheet can differ from the requested one.
    // Transform the viewport using the mounted sheet's native pixel scale.
    if (sameMode) {
      this.layers.set(sheet, this.active);
      place(root!, sheet, cam, view, serviceId);
    }
    if (this.pending?.id === request) return;
    this.pending?.abort.abort();
    this.pending = undefined;
    const cached = sheet.cached(id);
    const needService = serviceId && sheet.service?.id !== serviceId;
    this.loading.hidden = !!sameMode || !!cached;

    // A prepared surface is already laid out. Bring it to the front in
    // the click handler without replacing its SVG or rewriting paint URLs.
    const display = (svg: SVGSVGElement, service?: Sheet["service"]) => {
      sheet.remember(svg, service);
      if (svg !== root) this.show(sheet, svg);
      place(svg, sheet, cam, view, serviceId);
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
        const { svg, service } = await sheet.artwork(id, serviceId, abort.signal);
        // A background download may have finished after a newer selection.
        if (abort.signal.aborted) return;
        display(svg, service);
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
