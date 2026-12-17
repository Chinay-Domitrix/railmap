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
 * Own the visible sheet, one cached service sprite and one cancellable load.
 * Zone catalog changes are handled separately by changeZone in main.ts.
 */
export class Viewer {
  private service?: { id: string; levels: Record<number, string> };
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
    const levels = sheet.projection.levels;
    const level = levels.reduce(
      (a, b) => (Math.abs(Math.log(cam.scale / a)) < Math.abs(Math.log(cam.scale / b)) ? a : b),
      levels[0]
    );
    const id = sheet.prefix + level;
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
        this.service?.id === serviceId ? this.service.levels[current] : undefined
      );
    };
    if (sameMode) place(root!);
    if (this.pending?.id === request) return;
    this.pending?.abort.abort();
    this.pending = undefined;
    this.loading.hidden = !!sameMode;
    const needSheet = root?.dataset.sheet !== id;
    const needService = serviceId && this.service?.id !== serviceId;
    if (!needSheet && !needService) return;
    const abort = new AbortController();
    const done = (async () => {
      // A short delay avoids downloading each intermediate level during a
      // pinch. Never delay the initial sheet or a change of projection.
      if (sameMode && needSheet) await new Promise((resolve) => setTimeout(resolve, 110));
      if (abort.signal.aborted) return;
      try {
        // Fetch both parts under one cancellation token. A late response
        // must never paint the previous service on a newly selected sheet.
        async function asset(name: string) {
          const response = await fetch("/zones/" + name, { signal: abort.signal });
          if (!response.ok) throw Error("Map unavailable");
          return response.text();
        }
        const [markup, detail] = await Promise.all([
          needSheet ? asset(id + ".svg") : undefined,
          needService ? asset(serviceId + ".svg") : undefined
        ]);
        if (abort.signal.aborted) return;
        // Only undefined means the mounted asset can be reused. An empty
        // response is a broken asset and must go through validation too.
        if (detail !== undefined)
          this.service = { id: serviceId, levels: serviceLayers(detail, sheet.projection.levels) };
        if (markup !== undefined) {
          const staging = document.createElement("template");
          staging.innerHTML = markup;
          const svg = staging.content.querySelector("svg");
          if (svg?.dataset.sheet !== id) throw Error("Unexpected sheet");
          place(svg);
          this.map.replaceChildren(svg);
        } else {
          // No sheet was requested, so the mounted sheet already matched id.
          place(root!);
        }
        this.loading.hidden = true;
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
