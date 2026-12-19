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
import { scheduled, type Timetable } from "./timetable";
import { Fragments, visibleWindow, type Grid, type WindowPlan } from "./fragments";
import { preloadMargin, zoneAsset } from "./preview";
import { parseMapSvg } from "./map-svg";
import { decodeAsset, readAsset, showLoadError } from "./assets";

// Use a single surface on small devices. Painting a second projection behind
// the first can block the first drag on touch browsers without a RAM hint.
export const lowMemory =
  ("deviceMemory" in navigator && Number(navigator.deviceMemory) <= 4) || matchMedia("(pointer: coarse)").matches;

/**
 * One projection of the compiled atlas. levels is ascending in pixels per
 * world unit. fitting holds the measured bounds at each level, while limit
 * restricts the camera center. extent includes extra sheet space for labels.
 */
type Projection = {
  tiles?: Record<number, Grid>;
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
  nearby: number[][];
  timetable?: Timetable;
  drawings?: Record<string, string>;
  labels: Annotations;
  schematic?: Projection;
  geographic: Projection;
};

type Drawing = { id: string; key: string; plan?: WindowPlan };
const fragments = new Fragments(lowMemory ? 1_500_000 : 5_000_000);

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
  // Keep one extra zoom level only on devices with room for a second drawing.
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
  private window?: { hour: number; data: ZoneData };

  /** Keep a single filtered index per projection, independent of camera scale. */
  atHour(hour?: number) {
    if (hour === undefined) return this.data;
    if (this.window?.hour !== hour) {
      this.window = { hour, data: scheduled(this.data, this.catalog.timetable!, hour) };
    }
    return this.window.data;
  }

  /** Match the geometric midpoints used by the camera's fit calculation. */
  drawing(cam: Camera, mounted?: Drawing): Drawing {
    const level = nearestLevel(this.projection.levels, cam.scale);
    const id = this.prefix + level;
    const grid = this.projection.tiles?.[level];
    const current = mounted?.id === id ? mounted.plan : undefined;
    const plan = grid && visibleWindow(id, grid, this.dimensions(level), cam, current);
    return { id, key: plan?.key ?? id, plan };
  }

  /** Commit only a result that still matches the requested camera and selection. */
  remember(svg: SVGSVGElement, service = this.service) {
    this.service = service;
    const id = svg.dataset.window ?? svg.dataset.sheet!;
    this.drawings.delete(id);
    this.drawings.set(id, svg);
    if (this.drawings.size > (lowMemory ? 1 : 2)) this.drawings.delete(this.drawings.keys().next().value!);
  }

  release() {
    this.window = undefined;
    this.drawings.clear();
    this.service = undefined;
  }

  cached(id: string) {
    return this.drawings.get(id);
  }

  /** Share speculative downloads with a click arriving mid-request. Only a
   * foreground-only fetch is tied to the gesture that started it. */
  private load(id: string, read: (options: RequestInit) => Promise<SVGSVGElement>, signal?: AbortSignal) {
    const pending = this.preparing.get(id);
    if (pending) return pending;
    const options: RequestInit = signal ? { signal } : { priority: "low" };
    const ready = read(options);
    if (signal) return ready;
    this.preparing.set(id, ready);
    return ready.finally(() => this.preparing.delete(id));
  }

  /** A line overlay uses an independent sprite containing every zoom level. */
  serviceId(view: View) {
    if (!view.highlight) return "";
    const route = this.atHour(view.hour).routes.get(view.highlight)!;
    return this.prefix + "line-" + (route.artwork ?? route.id);
  }

  async artwork(drawing: Drawing, serviceId: string, signal?: AbortSignal) {
    const [svg, detail] = await Promise.all([
      this.cached(drawing.key) ?? this.load(drawing.key, (options) => this.readDrawing(drawing, options), signal),
      serviceId && this.service?.id !== serviceId
        ? this.load(serviceId, (options) => this.readService(serviceId, options), signal)
        : undefined
    ]);
    return {
      svg,
      service: detail ? { id: serviceId, levels: serviceLayers(detail, this.projection.levels) } : undefined
    };
  }

  /** A press may start the transfer before the catalog is available. Use
   * the same validation for that response and for ordinary level changes. */
  decodeDrawing(id: string, bytes: ArrayBuffer | string, signal?: AbortSignal) {
    const url = typeof bytes === "string" ? zoneAsset(id + "-base.json") : drawingPath(id);
    return decodeAsset(url, async () => {
      const svg = await parseMapSvg(bytes, this.catalog.drawings?.[id], signal);
      if (svg.dataset.sheet !== id || !svg.querySelector("#targets")) throw Error("Unexpected sheet");
      return svg;
    });
  }

  private async readDrawing({ id, key, plan }: Drawing, options: RequestInit) {
    if (!this.data.schematic) preloadMargin(id);
    if (!plan) return this.decodeDrawing(id, await downloadDrawing(id, options));
    // On first load there is no interactive drawing to keep responsive.
    const signal = this.drawings.size ? options.signal! : undefined;
    const svg = await fragments.drawing(id, plan, options, (source) => this.decodeDrawing(id, source, signal));
    svg.dataset.window = key;
    return svg;
  }

  private readonly readService = async (id: string, options: RequestInit) => {
    const bytes = await downloadDrawing(id, options);
    return decodeAsset(drawingPath(id), () => parseMapSvg(bytes));
  };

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

function drawingPath(id: string) {
  return zoneAsset(id + ".svg");
}

export function downloadDrawing(id: string, options: RequestInit) {
  return readAsset(drawingPath(id), (response) => response.arrayBuffer(), options);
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

/** Stroke, casing and target have the same membership. A shared station
 * needs at least one scheduled call on a visible network, not just a nearby
 * stripe. Test its own calls rather than the all-hours operator list. */
function visibleElement(node: SVGElement, data: ZoneData, view: View) {
  const { st, net, services, route } = node.dataset;
  if (!view.showNames && (node.tagName === "text" || node.hasAttribute("data-label"))) return false;
  if (st !== undefined)
    return data.rail.stations[+st].routes.some((id) => view.visible.has(data.routes.get(id)!.network));
  if (!net!.split(" ").some((n) => view.visible.has(n))) return false;
  const members = services || route;
  return view.hour === undefined || !members || members.split(" ").some((id) => data.routes.has(id));
}

/** Clone the prebuilt foreground, never modifying a cached level. A trip
 * may continue into another hour, but only calls inside the window get dots. */
function serviceGroup(foreground: SVGSymbolElement, data: ZoneData, view: View, highlight: string) {
  const group = document.createElementNS(svgNS, "g");
  group.id = "selection";
  group.dataset.service = highlight;
  for (const child of foreground.children) group.append(child.cloneNode(true));
  if (!view.showNames) {
    for (const caption of group.querySelectorAll("[data-caption]")) caption.setAttribute("display", "none");
  }
  if (view.hour !== undefined) {
    for (const node of group.querySelectorAll<SVGElement>("[data-st]")) {
      if (!data.rail.stations[Number(node.dataset.st)].routes.includes(highlight)) node.remove();
    }
  }
  return group;
}

/** Never dim the base until matching foreground artwork is available. A
 * station change with unchanged layers updates just the independent pin. */
function applyFilters(root: SVGSVGElement, sheet: Sheet, level: number, view: View, foreground?: SVGSymbolElement) {
  const { visible, showNames, selected } = view;
  const highlight = foreground ? view.highlight : undefined;
  // Changing a pin must not walk every label, stroke and hit target.
  const station = selected?.toString();
  if (root.dataset.station !== station) {
    if (station === undefined) delete root.dataset.station;
    else root.dataset.station = station;
    setPin(root, sheet, level, selected);
  }
  const key = [[...visible].join(","), showNames, highlight, view.hour].join("|");
  if (root.dataset.filters === key) return;
  const first = !root.dataset.filters;
  root.dataset.filters = key;
  root.querySelector("#selection")?.remove();
  const data = sheet.atHour(view.hour);
  const target = root.querySelector("#targets")!;
  if (!(first && visible.size === data.networks.size && showNames && !highlight && view.hour === undefined)) {
    for (const node of root.querySelectorAll<SVGElement>("[data-net]")) {
      const hide = (highlight && node.hasAttribute("data-st")) || !visibleElement(node, data, view);
      if (hide) node.setAttribute("display", "none");
      else node.removeAttribute("display");
    }
  }
  target.previousElementSibling!.setAttribute("opacity", highlight ? ".14" : "1");
  for (const node of root.querySelectorAll("[data-context]")) {
    if (highlight) node.setAttribute("display", "none");
    else node.removeAttribute("display");
  }
  if (highlight && foreground) root.append(serviceGroup(foreground, data, view, highlight));
}

function setPin(root: SVGSVGElement, sheet: Sheet, level: number, selected?: number) {
  root.querySelector("#pin")?.remove();
  if (selected !== undefined) {
    const [x, y] = screen(sheet.dimensions(level), sheet.data.rail.stations[selected].xy);
    const pin = document.createElementNS(svgNS, "g");
    pin.id = "pin";
    pin.setAttribute("transform", "translate(" + x + " " + y + ")");
    pin.setAttribute("pointer-events", "none");
    pin.innerHTML =
      '<circle r="13" fill="white" stroke="white" stroke-width="6"/><circle r="13" fill="white" stroke="#2268d8" stroke-width="4"/><circle r="5" fill="#142238"/>';
    root.querySelector("#targets")!.parentElement!.after(pin);
  }
}

/**
 * Move the already painted sheet as a single layer during input. The SVG
 * overflows into a clipped viewport, so newly exposed edges remain visible.
 * Always transform from the last settled viewBox, avoiding accumulated drift.
 * SVG hit testing follows the transform. Placement restores full resolution.
 */
function moveSurface(svg: SVGSVGElement, level: number, cam: Camera, cx: number, cy: number) {
  const box = svg.viewBox.baseVal;
  const ratio = cam.scale / level;
  const x = cam.width / 2 + (box.x - cx) * ratio;
  const y = cam.height / 2 + (box.y - cy) * ratio;
  svg.parentElement!.style.transform = `translate3d(${x}px,${y}px,0) scale(${(box.width * ratio) / cam.width})`;
}

/**
 * The soft margin covers the whole region, even on a street-level sheet.
 * Align its prepainted image to the native sheet once per settled camera.
 * The crisp interior and hit targets stay in the SVG. Only viewer CSS hides
 * the original effects, so a cloned export retains the vector originals.
 */
function placeMargin(layer: HTMLElement, svg: SVGSVGElement, native: Camera, cam: Camera, x: number, y: number) {
  const ratio = cam.scale / native.scale;
  const id = svg.dataset.sheet!;
  const style = layer.style;
  style.removeProperty("transform");
  const margin = svg.querySelector("g[mask], rect[filter]");
  layer.toggleAttribute("data-margin", !!margin);
  if (!margin) return;
  style.setProperty("--margin-light", `url("${zoneAsset(id + "-margin.webp")}")`);
  style.setProperty("--margin-dark", `url("${zoneAsset(id + "-margin-dark.webp")}")`);
  style.setProperty("--margin-x", cam.width / 2 - x * ratio + "px");
  style.setProperty("--margin-y", cam.height / 2 - y * ratio + "px");
  style.setProperty("--margin-width", native.width * ratio + "px");
  style.setProperty("--margin-height", native.height * ratio + "px");
  const prefix = layer.hasAttribute("data-original") ? "" : id + "-";
  style.setProperty("--interior", `url(#${prefix}coverage)`);
}

/** Place the camera and filter the map before exposing it to the user. */
function place(svg: SVGSVGElement, sheet: Sheet, cam: Camera, view: View, serviceId: string, layer?: HTMLElement) {
  const current = Number(svg.dataset.sheet!.slice(sheet.prefix.length));
  const native = sheet.dimensions(current);
  const [cx, cy] = screen(native, cam.center);
  if (!layer) moveSurface(svg, current, cam, cx, cy);
  else {
    placeMargin(layer, svg, native, cam, cx, cy);
    const width = (cam.width * current) / cam.scale,
      height = (cam.height * current) / cam.scale;
    const box = [cx - width / 2, cy - height / 2, width, height].join(" ");
    if (svg.getAttribute("viewBox") !== box) svg.setAttribute("viewBox", box);
    if (svg.getAttribute("width") !== String(cam.width)) svg.setAttribute("width", String(cam.width));
    if (svg.getAttribute("height") !== String(cam.height)) svg.setAttribute("height", String(cam.height));
  }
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
  private mounted?: Drawing;
  private paintedScale = 0;
  private dragging = false;
  private releasedAt = -Infinity;
  private settleTimer = 0;
  private settleFrame = 0;
  private settle?: (exporting?: boolean) => void;
  private failure?: unknown;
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
    const drawing = sheet.drawing(cam);
    const serviceId = sheet.serviceId(view);
    const ticket = Symbol();
    this.forecasts.set(sheet, ticket);
    const { svg, service } = await sheet.artwork(drawing, serviceId);
    if (this.forecasts.get(sheet) !== ticket || this.layers.get(sheet) === this.active) return;
    sheet.remember(svg, service);
    const layer = this.layerFor(sheet);
    this.mount(layer, svg);
    restore(svg);
    place(svg, sheet, cam, view, serviceId, layer);
    park(svg);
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
      if (lowMemory) {
        for (const [old, surface] of this.layers) {
          if (surface === this.active) {
            old.release();
            surface.remove();
            this.layers.delete(old);
          }
        }
      }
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

  /** An export needs native coordinates even in the last frame of a pinch.
   * Background preparation must never force a gesture to settle early. */
  async ready(exporting = false) {
    if (exporting) this.settle?.(true);
    await this.pending?.done;
    // A failed switch keeps the old sheet visible. It must never be saved
    // as the new projection or as a line whose overlay did not arrive.
    if (exporting && this.failure) throw this.failure;
  }

  private cancelRedraw() {
    clearTimeout(this.settleTimer);
    cancelAnimationFrame(this.settleFrame);
  }

  /** The first pointer can catch a wheel zoom that is still settling. */
  beginDrag() {
    this.dragging = true;
    this.cancelRedraw();
  }

  /** A pinch can continue as a drag. Only the last pointer releases the
   * camera. A failed download must still wait for an explicit retry. */
  endDrag(moved: boolean) {
    this.dragging = false;
    if (moved) this.releasedAt = performance.now();
    if (this.settle && !this.failure) this.scheduleRedraw(this.settle);
  }

  /**
   * Wait for the transformed surface to paint before timing idle input.
   * Allow two measured frames for queued wheel events. A pointer can
   * lift before its final move renders. Measure the re-grab interval
   * from release so both event orders postpone the same expensive rebuild.
   */
  private scheduleRedraw(finish: () => void) {
    const start = performance.now();
    this.settleFrame = requestAnimationFrame(() => {
      const frameMs = performance.now() - start;
      const idleMs = Math.max(64, Math.min(200, 2 * frameMs), this.releasedAt + 150 - start);
      this.settleTimer = window.setTimeout(() => {
        this.settleFrame = requestAnimationFrame(() => finish());
      }, idleMs);
    });
  }

  /**
   * Move the existing sheet immediately, then load missing artwork as needed.
   * The closest native scale minimizes the ratio between camera and sheet
   * scales in either direction. frameArtwork uses the same transition points.
   * Requests are keyed by sheet and service, allowing a pan to reuse an
   * in-flight download. Movement alone must never trigger a new layout.
   */
  update(sheet: Sheet, cam: Camera, view: View, moving = false) {
    this.cancelRedraw();
    this.settle = undefined;
    // Release the retry button's closure over the previous sheet and view,
    // including when navigation switches straight to a cached map.
    if (this.failure) {
      this.loading.hidden = true;
      this.loading.replaceChildren();
      this.failure = undefined;
    }
    const serviceId = sheet.serviceId(view);
    // A foreground gesture takes ownership of this sheet, even if it
    // shares the pending network request with an older background camera.
    this.forecasts.delete(sheet);

    const root = this.active.querySelector("svg");
    const sameMode = root?.dataset.sheet?.startsWith(sheet.prefix);
    // While zooming, the mounted sheet can differ from the requested one.
    // Transform the viewport using the mounted sheet's native pixel scale.
    if (sameMode) {
      this.layers.set(sheet, this.active);
      if (moving) {
        place(root!, sheet, cam, view, serviceId);
        this.pending?.abort.abort();
        this.pending = undefined;
        // A translation preserves native resolution. Leave it in place if
        // the mounted window still covers the camera, avoiding a second
        // paint on release. A zoom, missing overlay or export needs a
        // native viewBox. Always compare against the last *painted* scale.
        this.settle = (exporting) => {
          if (
            !exporting &&
            cam.scale === this.paintedScale &&
            !root!.hasAttribute("data-pending") &&
            sheet.drawing(cam, this.mounted).key === this.mounted!.key
          )
            return;
          this.update(sheet, cam, view);
        };
        if (!this.dragging) this.scheduleRedraw(this.settle);
        return;
      }
    }
    // While dragging, transform the existing SVG without enumerating cells.
    // A new window at the same native scale can require different features.
    const drawing = sheet.drawing(cam, this.mounted);
    const request = drawing.key + ":" + serviceId;
    if (this.pending?.id === request) return;
    this.pending?.abort.abort();
    this.pending = undefined;
    const cached = sheet.cached(drawing.key);
    const needService = serviceId && sheet.service?.id !== serviceId;
    this.loading.hidden = !!sameMode || !!cached;
    if (!this.loading.hidden) this.loading.textContent = "Loading map…";

    // A prepared surface is already laid out. Bring it to the front in
    // the click handler without replacing its SVG or rewriting paint URLs.
    const display = (svg: SVGSVGElement, service?: Sheet["service"]) => {
      this.mounted = drawing;
      this.paintedScale = cam.scale;
      sheet.remember(svg, service);
      delete svg.dataset.pending;
      if (svg !== root) this.show(sheet, svg);
      place(svg, sheet, cam, view, serviceId, this.active);
      this.loading.hidden = true;
    };
    // Keep the previous native viewBox throughout a transfer. Relaying out
    // a partial sheet at a distant camera would expose a blank map on error.
    if (cached && !needService) return display(cached);
    if (sameMode) root!.dataset.pending = "";
    const abort = new AbortController();
    const done = (async () => {
      try {
        const { svg, service } = await sheet.artwork(drawing, serviceId, abort.signal);
        // A background download may have finished after a newer selection.
        if (abort.signal.aborted) return;
        display(svg, service);
      } catch (e) {
        if (!abort.signal.aborted) {
          this.failure = e;
          if (sameMode) {
            this.active.style.removeProperty("transform");
          }
          // Retrying from either the banner or the export dialog must fetch
          // the missing drawing before the viewer considers the map ready.
          this.settle = () => this.update(sheet, cam, view);
          showLoadError(this.loading, e, "Could not load this view", "Move the map to retry.", this.settle);
          console.error(e);
        }
      } finally {
        if (!abort.signal.aborted) this.pending = undefined;
      }
    })();
    this.pending = { id: request, abort, done };
  }
}
