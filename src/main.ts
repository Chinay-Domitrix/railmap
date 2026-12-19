// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Own the camera, active projection and user selections. UI event handlers
 * change this state, then draw() coalesces updates into one animation frame.
 * The viewer moves an already drawn sheet. Only changes that affect a control
 * should cause React to render that control again.
 */
import "./style.css";
import { applyHours, expandIndex, readHours } from "./catalog";
import { AssetError, readAsset, showLoadError } from "./assets";
import manifest from "../public/zones/index.json";
import { Sheet, Viewer, lowMemory, nearestLevel, downloadDrawing, type Catalog } from "./viewer";
import {
  bounds,
  project,
  scaleBar,
  world,
  unproject,
  type Camera,
  type Route,
  type Box,
  type Insets,
  type XY,
  type Zone,
  type View,
  type ZoneData
} from "./geo";

import { zoneAsset, clearPreview, landings, pressPreview, showPreview, type DiagramFrame } from "./preview";
import type { Panel } from "./ui";
const $ = (id: string) => document.getElementById(id)!;
const map = $("viewport");
// The viewport is fixed below the header. Read its origin at the same time
// as its size so a wheel or pinch event never forces layout of a moving SVG.
let viewportBounds = map.getBoundingClientRect();
let panel: Panel | undefined,
  expanded = true,
  sources = "";
let redrawUI: (panelChanged: boolean) => void = () => {};
const mobile = () => matchMedia("(max-width:700px)").matches;
const cam: Camera = { center: [0, 0], scale: 1, width: map.clientWidth, height: map.clientHeight };
let view: View = { visible: new Set(), showNames: true };
// Resolve links against the bundled registry. A URL fragment can select a
// known zone, but cannot supply a catalog URL or a path to another resource.
const zones = (manifest as Zone[]).map((zone) => ({ ...zone, catalog: zoneAsset(zone.id + "-index.json") }));
type RegisteredZone = (typeof zones)[number];
let data: ZoneData, atlas: Sheet, geographic: Sheet, schematic: Sheet | undefined;
let moving = false;
let frame = 0,
  lastUi = "",
  lastPanel = "";
const viewer = new Viewer($("map"), $("loading"));
type Framing = Pick<Camera, "center" | "scale">;
let overview: Framing;
let minimum: Framing;

// Keep the panel trail out of the URL and the per-frame render key. A corridor
// is the exact set of services hit by the pointer, which a route ID cannot recover.
type DetailVisit = Framing & { panel: Panel; schematic?: boolean; visible: Set<string> };
let detailHistory: DetailVisit[] = [];

/**
 * Keep the tightest view tied to the last compiled sheet. Smaller screens
 * need more surrounding track to keep the next station visible.
 */
function maxZoom(levels = atlas.projection.levels) {
  const last = levels.at(-1)!;
  return mobile() ? last * 0.75 : last;
}

/**
 * At minimum zoom, center the whole zone. On a small screen, long terminal
 * names can be wider than the rail network. Keep the lower limit below Fit
 * so constraining the camera never undoes its measured label margins.
 */
function minimumFrame(): Framing {
  const [left, top, right, bottom] = atlas.projection.limit;
  const width = (cam.width - 40) / (right - left);
  const height = (cam.height - 40) / (bottom - top);
  return {
    center: [(left + right) / 2, (top + bottom) / 2],
    scale: Math.max(1, Math.min(width * 0.55, height * 0.55, overview.scale * 0.9))
  };
}

/** Apply the same zoom and center limits to gestures, controls, links and programmatic focus. */
function constrain() {
  cam.scale = Math.max(minimum.scale, Math.min(maxZoom(), cam.scale));
  if (cam.scale === minimum.scale) {
    cam.center = minimum.center;
    return;
  }
  const { limit } = atlas.projection;
  cam.center = cam.center.map((n, i) => Math.min(limit[2 + i], Math.max(limit[i], n))) as XY;
}

/**
 * Synchronize the SVG, controls and URL after state changes. The control key
 * omits the exact camera center and scale so a pan normally adjusts only the
 * sheet transform. Write the final URL after rapid movements settle.
 */
function render(now = performance.now()) {
  cancelAnimationFrame(frame);
  frame = 0;
  if (!atlas) return;
  if (zoomAnimation) advanceZoom(zoomAnimation, now);
  constrain();
  // Paint the card before asking WebKit to repaint the SVG for a pin or
  // service overlay. A quick second tap can skip that repaint entirely.
  if (pendingTap?.cardFirst) {
    pendingTap.cardFirst = false;
    draw();
  } else viewer.update(atlas, cam, view, moving);
  moving = false;
  document.querySelector("main")!.classList.toggle("detailed", cam.scale > (data.schematic ? 1450 : 2600));
  document.querySelector("main")!.classList.toggle("schematic", !!data.schematic);
  // The map style only affects the header. Reuse network controls when
  // switching projections unless their content or zoom limits also change.
  const panelState = JSON.stringify([
    data.zone.id,
    expanded,
    panel,
    detailHistory.length,
    view.showNames,
    view.hour,
    [...view.visible],
    cam.scale < maxZoom(),
    cam.scale > minimum.scale
  ]);
  const ui = [panelState, data.schematic, cam.width, cam.height].join("|");
  const changed = lastUi !== ui;
  if (changed) {
    lastUi = ui;
    redrawUI(panelState !== lastPanel);
    lastPanel = panelState;
    $("scale").hidden = !!data.schematic;
    $("north").hidden = !!data.schematic;
    schedulePreparation();
  }
  if (!data.schematic) {
    // Mercator scale changes with latitude. Leave the overlay alone when a
    // pan keeps the same rounded length and distance.
    const scale = scaleBar(cam);
    const bar = $("scale");
    const width = scale.length + "px";
    if (bar.style.width !== width) bar.style.width = width;
    if (bar.textContent !== scale.label) bar.textContent = scale.label;
  }

  hideTooltip();
  clearTimeout(saveTimer);
  if (changed || !location.hash) savePosition();
  else saveTimer = window.setTimeout(savePosition, 100);
}
let saveTimer = 0;

/**
 * Replace the current history entry to avoid one entry per pan. The path
 * identifies the region. In the fragment, lon and lat hold degrees for a
 * geographic view or diagram coordinates for a schematic view.
 */
function savePosition() {
  const [lon, lat] = data.schematic ? cam.center : unproject(cam.center);
  const q = new URLSearchParams({
    lon: lon.toFixed(5),
    lat: lat.toFixed(5),
    // A saved minimum must reopen at the limit after integer rounding.
    s: String(cam.scale === minimum.scale ? Math.floor(cam.scale) : Math.round(cam.scale))
  });
  q.set("view", data.schematic ? "schematic" : "geographic");
  if (view.visible.size !== data.networks.size) q.set("networks", [...view.visible].join(","));
  if (!view.showNames) q.set("labels", "0");
  if (view.hour !== undefined) q.set("hour", String(view.hour));
  if (view.highlight) q.set("line", view.highlight);
  if (view.selected !== undefined) q.set("station", String(view.selected));
  history.replaceState(null, "", "/map/" + data.zone.id + "/" + location.search + "#" + q.toString());
}

/** Schedule at most one render per frame, using the latest mutable camera and selection. */
function draw() {
  if (!frame) frame = requestAnimationFrame(render);
}

/** Move in world coordinates. Clamp immediately so the next pointer event sees the actual scale. */
function position(center: XY, scale: number, gesture = false) {
  zoomAnimation = undefined;
  moving = gesture;
  cam.center = center;
  cam.scale = scale;
  constrain();
  draw();
}

/** Activate a projection and its bounds together. Geographic-only zones have no schematic sheet. */
function setMap(mode: string) {
  cancelTap();
  atlas = mode === "schematic" && schematic ? schematic : geographic;
  data = atlas.atHour(view.hour);
  overview = networkFrame();
  minimum = minimumFrame();
}

/**
 * Carry station and line IDs across projections. Refit their new geometry
 * because the schematic has no point-by-point inverse to geographic space.
 * The mode toggle is mounted after the catalog arrives and only forwards
 * changes to a different, available projection.
 */
function switchView(mode: string) {
  clearPreview();
  const { selected, highlight } = view;
  setMap(mode);
  if (selected !== undefined || highlight) {
    const frame = selectionFrame(atlas);
    position(frame.center, frame.scale);
  } else {
    reset();
    // The static sheet has every network and label. Never flash it over a
    // filtered map, station pin or service selection.
    const { id, key } = atlas.drawing(cam);
    const hint = landings[data.zone.id]?.[data.schematic ? "schematic" : "geographic"];
    if (
      view.hour === undefined &&
      hint &&
      !atlas.cached(key) &&
      view.showNames &&
      view.visible.size === data.networks.size
    ) {
      const image = showPreview(id, hint, cam);
      render();
      void viewer.ready().then(() => image.remove());
      return;
    }
  }
  render();
}

/** Restore the landing camera for this projection while retaining layer and label preferences. */
function reset() {
  closeDetail();
  const frame = landingFrame(atlas, expanded);
  position(frame.center, frame.scale);
}

/** Compute a background camera without temporarily mutating the active projection. */
function landingFrame(sheet: Sheet, panelOpen: boolean): Framing {
  return initialFrame(sheet.data.zone, sheet.data.schematic ? sheet.projection : undefined, panelOpen);
}

/** Both a cold request and the viewer must choose the same camera. Only the
 * diagram needs measured label bounds. Geographic scale comes from the registry. */
function initialFrame(zone: Zone, diagram: DiagramFrame | undefined, panelOpen: boolean): Framing {
  if (diagram) {
    if (!mobile()) return networkFrame(true, diagram, panelOpen);
    return { center: diagram.focus!, scale: Math.max(cam.width / 1.05, cam.height / 0.78) };
  }
  const { center, mobileCenter, width } = zone;
  return {
    center: project(mobile() ? mobileCenter || center : center),
    scale: mobile()
      ? Math.max(1150 / width, cam.width / (width * 0.38))
      : Math.max(cam.width / width, cam.height / (width * 0.59))
  };
}

/**
 * Fit the measured paper and lettering. Landing reserves less padding than the explicit Fit action.
 */
function fitNetwork() {
  closeDetail();
  position(overview.center, overview.scale);
}

/** Measure the usable rectangle only when the map or its controls change size. */
function networkFrame(landing = false, projection: DiagramFrame = atlas.projection, panelOpen = expanded) {
  const compact = mobile();
  // Fit within the unobstructed rectangle. With the panel collapsed
  // the opposing margins are equal. The open panel reserves its own gutter.
  const right = compact ? 22 : landing ? 56 : 84;
  const left = compact || !panelOpen ? right : landing ? 296 : 306;
  const padding = panelOpen && !compact ? (landing ? 52 : 70) : 88;
  // On a landscape phone two desktop gutters can push Fit below the
  // minimum scale. Reserve the bottom switch first on these short screens.
  const vertical = Math.min(2 * padding, cam.height / 4);
  const bottom = Math.min(padding, vertical, Math.max(vertical / 2, 66));
  const top = vertical - bottom;
  return frameArtwork((level) => projection.fitting[level], [left, top, right, bottom], projection.levels);
}

/** Preserve both overview choices across rotation, without resetting a closer view. */
function refreshOverview() {
  const atMinimum = cam.scale === minimum.scale;
  const fitted = cam.scale === overview.scale;
  overview = networkFrame();
  minimum = minimumFrame();
  if (atMinimum) position(minimum.center, minimum.scale);
  else if (fitted) position(overview.center, overview.scale);
}

/**
 * Expand the route bounds by each sheet's measured text overhang. The catalog
 * stores these margins in native pixels, while frameArtwork expects world units.
 */
function serviceFrame(sheet: Sheet, route: Route): Framing {
  // The desktop detail card is 302px wide. On mobile the card is a bottom
  // sheet capped at 40dvh. Leave the mode control clear of the last stop.
  const inset: Insets = mobile() ? [10, 14, 10, window.innerHeight * 0.4 + 28] : [342, 34, 84, 90];
  const [x, y, u, v] = bounds(route.paths.flat());
  return frameArtwork(
    (level) => {
      const [left, top, right, bottom] = route.margins![level];
      return [x - left / level, y - top / level, u + right / level, v + bottom / level];
    },
    inset,
    sheet.projection.levels
  );
}

/**
 * The set of printed names changes with scale. Try each sheet's extents
 * at its own zoom range, from the most detailed sheet down.
 */
function frameArtwork(extent: (level: number) => Box, [left, top, right, bottom]: Insets, levels: number[]): Framing {
  // Sheet validates that there is at least one level. The first level
  // has no lower switching point and fits even on a very small viewport.
  for (let i = levels.length - 1; ; i--) {
    const [x1, y1, x2, y2] = extent(levels[i]);
    // Viewer.update chooses the nearest scale by ratio. The geometric
    // mean is the switching point. Stay one unit below the upper boundary
    // so rounding the scale in a copied URL cannot change the fitted sheet.
    const max = i + 1 < levels.length ? Math.sqrt(levels[i] * levels[i + 1]) - 1 : maxZoom(levels);
    const scale = Math.max(
      1,
      Math.min(max, (cam.width - left - right) / (x2 - x1), (cam.height - top - bottom) / (y2 - y1))
    );
    if (i > 0 && scale <= Math.sqrt(levels[i - 1] * levels[i])) continue;
    // Convert asymmetric screen gutters to an offset in world units.
    const centerX = (x1 + x2) / 2 - (left - right) / (2 * scale);
    const centerY = (y1 + y2) / 2 - (top - bottom) / (2 * scale);
    return { center: [centerX, centerY], scale };
  }
}

/** Keep the same map point under the finger even when the scale hits a limit. */
function scaleAt(scale: number, point: XY) {
  const fixed = world(cam, point);
  cam.scale = scale;
  constrain();
  const after = world(cam, point);
  cam.center = [cam.center[0] + fixed[0] - after[0], cam.center[1] + fixed[1] - after[1]];
  moving = true;
}

function zoom(k: number, point: XY = [cam.width / 2, cam.height / 2]) {
  scaleAt(cam.scale * k, point);
  constrain();
  draw();
}

type ZoomAnimation = { point: XY; last: number; elapsed: number; from: number; to: number };
let zoomAnimation: ZoomAnimation | undefined;

function doubleTap(point: XY) {
  // A browser may synthesize a click after pointerup, targeting a button
  // under the finger in the outgoing card. Consume only this gesture's click.
  document.addEventListener("click", consumeZoomClick, { capture: true, once: true });
  const to = Math.min(cam.scale * 2, maxZoom());
  if (to === cam.scale) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return zoom(2, point);
  zoomAnimation = { point, from: cam.scale, to, last: performance.now(), elapsed: 0 };
  draw();
}

function consumeZoomClick(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
}

/** Use elapsed time on high-refresh screens, but never let a slow paint
 * consume more than 32 ms of the zoom. The cubic eases in and out so the
 * first frame after lifting a finger and the final frame both move gently. */
function advanceZoom(animation: ZoomAnimation, now: number) {
  const { point, from, to } = animation;
  animation.elapsed += Math.min(32, Math.max(0, now - animation.last));
  animation.last = now;
  const t = Math.min(1, animation.elapsed / 220);
  scaleAt(from + (to - from) * t * t * (3 - 2 * t), point);
  if (t < 1) draw();
  else zoomAnimation = undefined;
}

function toggleLayers(show: boolean) {
  expanded = show;
  refreshOverview();
  render();
}

/** The detail card and the map always describe the same selection. */
function displayDetail(next?: Panel) {
  panel = next;
  view.highlight = next?.type === "line" ? next.id : undefined;
  view.selected = next?.type === "station" ? next.i : undefined;
  draw();
}

/** Save the camera before a line or station moves it. Never retain the SVG or a mounted card. */
function openDetail(next: Panel) {
  if (panel) {
    detailHistory.push({
      panel,
      schematic: data.schematic,
      center: cam.center,
      scale: cam.scale,
      visible: new Set(view.visible)
    });
  }
  displayDetail(next);
}

/** Restore one visit without recording the panel we just left as another destination. */
function backToDetail() {
  const previous = detailHistory.pop();
  if (!previous) return; // A second click can arrive before React replaces the Back button.
  displayDetail(previous.panel);
  view.visible = previous.visible;
  // Diagram coordinates and geographic coordinates are unrelated. When the
  // projection changed, keep the current mode and frame the restored selection.
  const frame = previous.schematic === data.schematic ? previous : selectionFrame(atlas);
  position(frame.center, frame.scale);
}

function closeDetail() {
  detailHistory = [];
  displayDetail();
}

function showNetwork(id: string) {
  closeDetail();
  view.visible.add(id);
  panel = { type: "network", id };
}

/** Reserve space for the station card in the destination projection. */
function stationFrame(sheet: Sheet, [x, y]: XY): Framing {
  const scale = Math.min(maxZoom(sheet.projection.levels), Math.max(cam.scale, sheet.data.schematic ? 3600 : 4400));
  return {
    center: [x - (mobile() ? 0 : 130) / scale, y + (mobile() ? cam.height * 0.17 : 0) / scale],
    scale
  };
}

/** Opening a card and moving the camera are separate decisions on touchscreens. */
function focusDetail() {
  if (view.selected !== undefined) {
    for (const r of data.rail.stations[view.selected].routes) view.visible.add(data.routes.get(r)!.network);
  }
  const frame = selectionFrame(atlas);
  position(frame.center, frame.scale, view.selected !== undefined);
}

/** Focus by station index. Pass false to restore a saved camera. */
function station(i: number, focus = true) {
  if (!data.rail.stations[i]) return;
  openDetail({ type: "station", i });
  if (focus) focusDetail();
}

/** Show the route and its operator. Skip automatic framing when restoring an explicit camera. */
function line(id: string, focus = true) {
  const r = data.routes.get(id);
  if (!r) return;
  openDetail({ type: "line", id });
  view.visible.add(r.network);
  if (focus) focusDetail();
}

/**
 * Resolve a click against every visible SVG hit target under the pointer.
 * A stripe may stand for several services and a corridor for several stripes.
 * Open a chooser when the topmost painted path alone is ambiguous.
 */
function inspectTrack(id: string, p: XY, focus: boolean) {
  const { left, top } = viewportBounds;
  const ids = new Set<string>();
  if (data.routes.has(id)) ids.add(id);
  for (const el of document.elementsFromPoint(p[0] + left, p[1] + top)) {
    if (!(el instanceof SVGElement) || !viewer.active.contains(el)) continue;
    const services = el.dataset.corridor || el.dataset.services || el.dataset.route;
    if (services)
      for (const r of services.split(" "))
        if (data.routes.has(r) && view.visible.has(data.routes.get(r)!.network)) ids.add(r);
  }
  if (ids.size === 1) {
    line([...ids][0], focus);
    return;
  }
  closeDetail();
  panel = { type: "corridor", routes: [...ids] };
}
document.addEventListener("keydown", (e) => {
  if (
    document.querySelector("[role=dialog],[role=menu]") ||
    e.target instanceof HTMLInputElement ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    navigation ||
    !data
  )
    return;
  if (e.key === "Escape") {
    if (panel) closeDetail();
    else if (mobile()) toggleLayers(false);
  }
  if (["+", "="].includes(e.key)) zoom(1.55);
  if (e.key === "-") zoom(1 / 1.55);
  if (e.key.startsWith("Arrow") && !(e.target as Element).closest("[role=group],[role=radiogroup]")) {
    e.preventDefault();
    const delta = 90 / cam.scale;
    const [x, y] = cam.center;
    position(
      [
        x + delta * (Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft")),
        y + delta * (Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp"))
      ],
      cam.scale,
      true
    );
  }
});

/** Convert browser client coordinates to map pixels below the header. */
function local(e: MouseEvent): XY {
  return [e.clientX - viewportBounds.left, e.clientY - viewportBounds.top];
}
const touching = new Map<number, XY>();

// CSS pixels keep the gesture independent of display density. A fresh
// pointer ID is normal on the second tap, so match by time and proximity.
const tapWindowMs = 270;
const tapRadius = 28;
const pixelsPerDoubling = 140;
let pendingTap: { point: XY; timer: number; cardFirst: boolean; undo?: () => void } | undefined;
let secondTap = false;
let touchInput = false;
let pressedAt = 0;

// A new bottom sheet can cover the first tap. Keep just that fingertip-sized
// area available to the map until a second touch can no longer start a zoom.
const tapArea = document.createElement("div");
tapArea.className = "tap-area";
tapArea.style.width = tapArea.style.height = 2 * tapRadius + "px";
tapArea.hidden = true;
map.after(tapArea);

/** New input takes over at the last painted scale and cancels any pending refit. */
function cancelTap(event?: Event) {
  zoomAnimation = undefined;
  document.removeEventListener("click", consumeZoomClick, true);
  clearTimeout(pendingTap?.timer);
  pendingTap = undefined;
  // WebKit can retarget pointerup to the underlying button if the original
  // touch target disappears during pointerdown. Keep it until release.
  if (event?.target !== tapArea && !touching.size) tapArea.hidden = true;
}
document.addEventListener(
  "pointerdown",
  (event) => {
    if (event.target !== tapArea && !map.contains(event.target as Node)) cancelTap();
  },
  true
);
document.addEventListener("keydown", cancelTap, true);
window.addEventListener("blur", cancelTap);

/** Sample the active drag point or the midpoint and separation of the first two touches. */
function gesture() {
  const [a, b] = [...touching.values()];
  return b
    ? {
        point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as XY,
        distance: Math.hypot(a[0] - b[0], a[1] - b[1])
      }
    : { point: a, distance: 0 };
}
let moved = false,
  down: XY,
  hit: DOMStringMap | undefined;
function target(e: MouseEvent) {
  return (e.target as Element).closest<SVGElement>("[data-st],[data-route]")?.dataset;
}

function selectAt(point: XY, target?: DOMStringMap, focus = true) {
  if (target?.st) station(+target.st, focus);
  else if (target?.route) inspectTrack(target.route, point, focus);
  else if (panel) closeDetail();
  else if (mobile()) toggleLayers(false);
}

/** Show the card on release. A second tap must also undo any change to the
 * Back stack, including a corridor chooser that replaced the previous trail. */
function selectForTouch(point: XY, target: DOMStringMap) {
  const previous = panel;
  const trail = detailHistory.slice();
  const visible = new Set(view.visible);
  selectAt(point, target, false);
  tapArea.style.left = point[0] - tapRadius + "px";
  tapArea.style.top = point[1] - tapRadius + "px";
  tapArea.hidden = false;
  return () => {
    detailHistory = trail;
    view.visible = visible;
    displayDetail(previous);
  };
}

/** Only automatic framing and empty-map dismissal wait for a second tap. */
function finishTap(e: PointerEvent) {
  if (secondTap) return doubleTap(down);
  if (!touchInput || e.timeStamp - pressedAt > tapWindowMs) return selectAt(down, hit);
  const point = down;
  const undo = hit && selectForTouch(point, hit);
  pendingTap = {
    point,
    undo,
    cardFirst: !!undo,
    timer: window.setTimeout(() => {
      cancelTap();
      if (!undo) selectAt(point);
      else if (view.selected !== undefined || view.highlight) focusDetail();
    }, tapWindowMs)
  };
}

function beginGesture(e: PointerEvent) {
  if (e.button !== 0 || !data) return;
  const point = local(e);
  const first = pendingTap;
  cancelTap(e);
  touchInput = e.pointerType === "touch";
  secondTap = touchInput && !!first && Math.hypot(first.point[0] - point[0], first.point[1] - point[1]) <= tapRadius;
  if (secondTap) first!.undo?.();
  if (!touching.size) {
    viewer.beginDrag();
    pressedAt = e.timeStamp;
    moved = false;
    down = point;
    // Pointer capture retargets later events to the map. Preserve the
    // original station or stripe until release decides between tap and drag.
    hit = target(e);
  } else moved = true;
  touching.set(e.pointerId, point);
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  map.classList.add("dragging");
  hideTooltip();
}

function moveGesture(e: PointerEvent) {
  const p = local(e);
  if (!touching.has(e.pointerId)) {
    if (e.pointerType !== "mouse" || !data) return;
    const tooltip = $("tooltip"),
      d = target(e);
    const r = d?.route ? data.routes.get(d.route) : null;
    const title = d?.st
      ? data.rail.stations[+d.st].name
      : r
        ? data.networks.get(r.network)!.name + " · View lines"
        : "";
    tooltip.hidden = !title;
    if (title) {
      tooltip.textContent = title;
      tooltip.style.left = Math.max(5, Math.min(p[0] + 12, cam.width - tooltip.offsetWidth - 8)) + "px";
      tooltip.style.top = (p[1] > 55 ? p[1] - tooltip.offsetHeight - 13 : p[1] + 19) + "px";
    }
    return;
  }
  if (!moved && Math.hypot(p[0] - down[0], p[1] - down[1]) < (touchInput ? 7 : 4)) return;
  moved = true;
  if (secondTap) {
    // Keep the second contact fixed on the map. Incremental distances
    // reverse immediately at either zoom limit. Update the live point so
    // a second finger can take over with a pinch without a jump.
    const dy = p[1] - touching.get(e.pointerId)![1];
    touching.set(e.pointerId, p);
    zoom(2 ** (dy / pixelsPerDoubling), down);
    return;
  }
  // Apply the pinch ratio at the old midpoint first. Translate by the
  // midpoint movement at the new scale to combine pan and pinch in one frame.
  const prev = gesture();
  touching.set(e.pointerId, p);
  const next = gesture();
  if (prev.distance && next.distance) zoom(next.distance / prev.distance, prev.point);
  position(
    [
      cam.center[0] + (prev.point[0] - next.point[0]) / cam.scale,
      cam.center[1] + (prev.point[1] - next.point[1]) / cam.scale
    ],
    cam.scale,
    true
  );
}

/** Only a final pointerup may select a target. Cancellation and lost capture just end the gesture. */
function release(e: PointerEvent) {
  if (!touching.delete(e.pointerId)) return;
  if (!touching.size) {
    map.classList.remove("dragging");
    tapArea.hidden = true;
    if (!moved && e.type === "pointerup") finishTap(e);
    // Queue the new camera before settling the preceding gesture. Its render
    // cancels the old frame, so rapid station taps never assemble a window
    // that the next selection is about to discard.
    viewer.endDrag(moved);
  }
}
for (const surface of [map, tapArea]) {
  surface.addEventListener("pointerdown", beginGesture);
  surface.addEventListener("pointermove", moveGesture);
  surface.addEventListener("pointerup", release);
  surface.addEventListener("pointercancel", release);
  surface.addEventListener("lostpointercapture", release);
}
function hideTooltip() {
  const tooltip = $("tooltip");
  if (!tooltip.hidden) tooltip.hidden = true;
}
map.addEventListener("pointerleave", hideTooltip);
map.addEventListener("dblclick", (e) => {
  // Some browsers also synthesize a mouse double-click after two taps.
  if (!touchInput && !target(e)) zoom(2, local(e));
});
map.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    cancelTap();
    if (!data) return;
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? cam.height : 1);
    zoom(Math.exp(-Math.min(240, Math.max(-240, pixels)) * (e.ctrlKey ? 0.009 : 0.0025)), local(e));
  },
  { passive: false }
);
new ResizeObserver(() => {
  viewportBounds = map.getBoundingClientRect();
  cam.width = map.clientWidth;
  cam.height = map.clientHeight;
  if (atlas) refreshOverview();
  draw();
}).observe(map);

/** Keep a resolved entry for synchronous switches and share in-flight reads.
 * A rejected catalog is evicted so a future selection can retry. */
type ZoneSheets = { geographic: Sheet; schematic?: Sheet };
const catalogs = new Map<RegisteredZone, Promise<ZoneSheets>>();
const readyZones = new Map<RegisteredZone, ZoneSheets>();

function readZone(zone: RegisteredZone) {
  return readAsset(
    zone.catalog,
    async (response) => {
      const index = await response.json();
      const catalog: Catalog = index.rail ? expandIndex(index) : index;
      return {
        geographic: new Sheet(zone, catalog, "geographic"),
        schematic: catalog.schematic ? new Sheet(zone, catalog, "schematic") : undefined
      };
    },
    { priority: "high" }
  );
}

function validHour(hour?: number): hour is number {
  return hour !== undefined && Number.isInteger(hour) && hour >= 0 && hour < 168;
}

async function sheetsFor(zone: RegisteredZone, hour = view.hour) {
  let pending = readyZones.get(zone) ?? catalogs.get(zone);
  if (!pending) {
    pending = readZone(zone).finally(() => catalogs.delete(zone));
    catalogs.set(zone, pending);
  }
  const [region, schedule] = await Promise.all([
    pending,
    zone.timetable && validHour(hour) ? readHours(zone.id) : undefined
  ]);
  if (schedule) applyHours(region.geographic.catalog, schedule);
  return region;
}

function defaultPanel() {
  return cam.width > 980 && cam.height > 560;
}

function defaultView(sheet: Sheet): View {
  return { visible: new Set(sheet.data.networks.keys()), showNames: true };
}

// Keep speculative SVG work off the frame that presents a new selection.
// Coalesce rapid changes, including multiple changes to the layer filters.
let preparation = 0;
function schedulePreparation() {
  if (lowMemory) return;
  clearTimeout(preparation);
  // A detailed camera already owns the largest portion of the working
  // set. Do not fetch an offscreen window or sprite for a speculative view.
  if (atlas.drawing(cam).plan) return;
  void viewer.ready().then(() => {
    clearTimeout(preparation);
    preparation = window.setTimeout(prepareAlternate, 40);
  });
}

/** Use the same camera for preloading, changing projection and returning to a selection. */
function selectionFrame(sheet: Sheet) {
  const { selected, highlight } = view;
  if (selected !== undefined) return stationFrame(sheet, sheet.data.rail.stations[selected].xy);
  if (highlight) return serviceFrame(sheet, sheet.atHour(view.hour).routes.get(highlight)!);
  return landingFrame(sheet, expanded);
}

function prepareAlternate() {
  const other = data.schematic ? geographic : schematic;
  if (!other) return;
  const frame = selectionFrame(other);
  void viewer.prepare(other, { ...cam, ...frame }, { ...view, visible: new Set(view.visible) }).catch(() => {
    // A failed prediction must leave the current map usable. A click retries.
  });
}

/** Keep only the current and last visited cities. No picker entry triggers
 * a catalog or artwork request until it is selected. */
function retainVisited(zone: RegisteredZone, previous?: RegisteredZone) {
  const keep = new Set(previous ? [zone, previous] : [zone]);
  viewer.retain(keep);
  for (const cached of readyZones.keys()) if (!keep.has(cached)) readyZones.delete(cached);
}

let hourRequest = 0;
let navigation: { zone: RegisteredZone; controller: AbortController } | undefined;

/** Keep the picker and mode buttons usable for a second choice. Search,
 * exports and network controls still belong to the previous city. */
function setNavigation(next?: typeof navigation) {
  navigation = next;
  // The preview catches map input. Setting inert on the whole viewport
  // would invalidate styles for every node of every retained SVG.
  for (const el of document.querySelectorAll<HTMLElement>("#controls, #searchbox, #searchMobile, .actions")) {
    el.inert = !!next;
  }
  redrawUI(false);
}

/** Resolve a landing sheet without loading its station and service records. */
function destination(zone: RegisteredZone) {
  const hints = landings[zone.id];
  if (!hints) return;
  const diagram = data.schematic ? hints.schematic : undefined;
  const camera = initialFrame(zone, diagram, defaultPanel());
  const mode: keyof ZoneSheets = diagram ? "schematic" : "geographic";
  const bounds = hints[mode]!;
  const level = nearestLevel(bounds.levels, camera.scale);
  const id = [zone.id, mode, level].join("-");
  return { id, bounds, camera, mode, tiled: bounds.tiled.includes(level) };
}

/** Start both transfers on activation. Defer SVG work until the click so a
 * canceled press cannot block input or replace the current map. */
function requestZone(zone: RegisteredZone, { id, tiled }: NonNullable<ReturnType<typeof destination>>) {
  const controller = new AbortController();
  const drawing = tiled ? undefined : downloadDrawing(id, { signal: controller.signal, priority: "high" });
  const resources = Promise.all([sheetsFor(zone), drawing]);
  // A canceled press may never get a click. Handle early rejections, but
  // keep the original promise so a committed selection reports the cause.
  void resources.catch(() => undefined);
  return { id, controller, resources };
}

let pressedZone: ReturnType<typeof requestZone> | undefined;

function cancelPress() {
  pressedZone?.controller.abort();
  pressedZone = undefined;
}

function pressZone(zone: RegisteredZone) {
  cancelPress();
  if (readyZones.has(zone)) return;
  const target = destination(zone);
  if (target) {
    pressedZone = requestZone(zone, target);
    if (view.hour === undefined) pressPreview(target.id);
  }
}

/** Recheck the camera after a resize. Keyboard navigation can skip the
 * pointer press entirely, so a click must also be able to start the reads. */
function takeRequest(zone: RegisteredZone) {
  const target = destination(zone);
  if (!target) return;
  if (pressedZone?.id !== target.id) cancelPress();
  const request = pressedZone ?? requestZone(zone, target);
  pressedZone = undefined;
  return { ...request, target };
}

async function loadDestination(zone: RegisteredZone, request: ReturnType<typeof takeRequest>) {
  if (!request) return sheetsFor(zone);
  const { id, mode, bounds, camera } = request.target;
  if (view.hour === undefined) showPreview(id, bounds, { ...cam, ...camera });
  const [region, bytes] = await request.resources;
  const sheet = region[mode]!;
  const svg = bytes
    ? await sheet.decodeDrawing(id, bytes)
    : (await sheet.artwork(sheet.drawing({ ...cam, ...camera }), "", request.controller.signal)).svg;
  sheet.remember(svg);
  return region;
}

/** Cancel only the old gesture's drawing. Catalog reads can be shared by a
 * second click on the same city. Failed reads leave the existing map intact. */
async function visit(zone: RegisteredZone) {
  const request = takeRequest(zone);
  const controller = request?.controller ?? new AbortController();
  setNavigation({ zone, controller });
  const loading = $("loading");
  loading.textContent = "Loading " + zone.name + "…";
  loading.hidden = false;
  try {
    const region = await loadDestination(zone, request);
    if (controller.signal.aborted) return;
    return region;
  } catch (error) {
    if (!controller.signal.aborted) {
      controller.abort();
      showLoadError(loading, error, "Could not load " + zone.name, "Select it again to retry.", () =>
        controls.zone(zone)
      );
    }
  } finally {
    if (navigation?.controller === controller) {
      setNavigation();
      clearPreview();
    }
  }
}

/** Apply a complete catalog and optional URL state over the zone defaults. */
function activate(zone: RegisteredZone, region: ZoneSheets, params?: URLSearchParams) {
  const previous = data?.zone as RegisteredZone | undefined;
  readyZones.set(zone, region);
  ({ geographic, schematic } = region);
  // The initial HTML already contains one parsed sheet. Keep it available
  // even when the URL opens directly on the other projection.
  const initial = schematic ?? geographic;
  const embedded = viewer.active.querySelector<SVGSVGElement>(`svg[data-sheet^="${initial.prefix}"]`);
  if (embedded) initial.remember(embedded);
  sources = geographic.catalog.source;
  expanded = defaultPanel();
  // Only startup supplies URL parameters. Read the active mode after the
  // fetch so a toggle made while the new catalog loads also carries over.
  const useGeographic = params ? params.get("view") === "geographic" : !data.schematic;
  // A slot is relative to the destination's local week, never the device clock.
  const hour = params?.has("hour") ? Number(params.get("hour")) : view.hour;
  view = defaultView(geographic);
  if (geographic.catalog.timetable && validHour(hour)) view.hour = hour;
  setMap(useGeographic ? "geographic" : "schematic");
  // A bookmarked view can mount its controls before its SVG arrives. Keep
  // the preview cached for a return trip, but never reveal it under those controls.
  if (params && (atlas !== initial || !embedded)) viewer.active.replaceChildren();
  reset();
  if (params?.has("networks"))
    view.visible = new Set(
      params
        .get("networks")!
        .split(",")
        .filter((n) => data.networks.has(n))
    );
  if (params?.get("labels") === "0") view.showNames = false;
  if (params?.has("s")) {
    const lon = Number(params.get("lon")),
      lat = Number(params.get("lat")),
      s = Number(params.get("s"));
    if ([lon, lat, s].every(Number.isFinite) && Math.abs(lat) < 86 && s > 0)
      position(data.schematic ? [lon, lat] : project([lon, lat]), s);
  }
  // An explicit camera takes precedence over automatic route framing.
  // A line-only bookmark fits afresh for the device opening the link.
  if (params?.has("station")) station(Number(params.get("station")), false);
  else if (params?.has("line")) line(params.get("line")!, !params.has("s"));

  document.title = "Railmap — " + zone.name;
  $("loading").hidden = true;
  $("loading").textContent = "Loading map…";
  retainVisited(zone, previous);
  render();
}

/**
 * Bridge between React and the map. The getter reads current state on demand.
 * It exposes live camera and view objects, so components send mutations through
 * these actions. The exporter waits on ready() before cloning the active SVG.
 */
const controls = {
  get state() {
    return {
      map: viewer.active,
      pendingZone: navigation?.zone,
      cam,
      data,
      nearby: geographic.catalog.nearby,
      posterSize: atlas.projection.posterSize,
      view,
      zones,
      expanded,
      panel,
      hasPreviousDetail: detailHistory.length > 0,
      sources,
      canSwitch: !!schematic,
      canZoomIn: cam.scale < maxZoom(),
      canZoomOut: cam.scale > minimum.scale
    };
  },
  ready: () => viewer.ready(true),
  async setHour(hour?: number) {
    const ticket = ++hourRequest;
    const { catalog } = atlas;
    if (hour !== undefined && !catalog.timetable) {
      const loading = $("loading");
      loading.hidden = false;
      loading.textContent = "Loading service hours…";
      try {
        const hours = await readHours(data.zone.id);
        if (ticket !== hourRequest) return;
        applyHours(catalog, hours);
        loading.hidden = true;
      } catch (error) {
        if (ticket === hourRequest)
          showLoadError(
            loading,
            error,
            "Could not load service hours",
            "Try again.",
            () => void controls.setHour(hour)
          );
        return;
      }
    }
    view.hour = hour;
    data = atlas.atHour(hour);
    // A corridor hit reflects the old timetable. A line that no longer runs
    // cannot be drawn. Stations and networks resolve their menus at render time.
    detailHistory = detailHistory.filter(
      ({ panel }) => panel.type !== "corridor" && (panel.type !== "line" || data.routes.has(panel.id))
    );
    if (panel?.type === "corridor" || (view.highlight && !data.routes.has(view.highlight))) closeDetail();
    if (view.highlight) {
      const frame = serviceFrame(atlas, data.routes.get(view.highlight)!);
      position(frame.center, frame.scale);
    }
    draw();
  },
  station,
  line,
  showNetwork,
  backToDetail,
  closeDetail,
  switchView,
  pressZone,
  cancelPress,
  zoom,
  reset,
  toggleLayers,
  resetMap() {
    hourRequest++;
    $("loading").hidden = true;
    view.hour = undefined;
    data = atlas.data;
    view.showNames = true;
    view.visible = new Set(data.networks.keys());
    reset();
  },
  fit: () => fitNetwork(),
  labels(on: boolean) {
    view.showNames = on;
    draw();
  },
  toggle(id: string) {
    if (view.visible.has(id)) view.visible.delete(id);
    else view.visible.add(id);
    draw();
  },
  async zone(zone: RegisteredZone) {
    hourRequest++;
    if (navigation) {
      navigation.controller.abort();
      setNavigation();
    }
    clearPreview();
    if (data.zone.id === zone.id) {
      $("loading").hidden = true;
      return reset();
    }
    const cached = readyZones.get(zone);
    const needsHours = view.hour !== undefined && zone.timetable && !cached?.geographic.catalog.timetable;
    const region = cached && !needsHours ? cached : await visit(zone);
    // A canceled or failed visit leaves the previous map and its controls in place.
    if (!region) return;
    activate(zone, region);
  }
};

/** Public interface for the controls. UI code can import the type without starting the map. */
export type Controls = typeof controls;

/** Resolve the initial hash before mounting controls so saved views render the correct panel. */
async function start() {
  const p = new URLSearchParams(location.hash.slice(1));
  // Older bookmarks could switch regions without updating the path.
  const requested = p.get("z") ?? document.documentElement.dataset.previewZone;
  const zone = zones.find((z) => z.id === requested) ?? zones[0];
  if (!viewer.active.querySelector("svg")) $("loading").hidden = false;
  // Start both requests together. A late catalog must never hide an earlier
  // script error by activating a map whose controls cannot be mounted.
  const [{ mountControls }, region] = await Promise.all([
    import("./ui").catch((cause) => {
      const script = document.querySelector<HTMLLinkElement>("#controls-module")!;
      throw new AssetError(new URL(script.href).pathname, "Could not load the map controls", "Reload to retry.", cause);
    }),
    sheetsFor(zone, Number(p.get("hour") ?? NaN))
  ]);
  activate(zone, region, p);
  redrawUI = mountControls(controls, () => {
    viewer.active.dataset.ready = "true";
    document.documentElement.classList.remove("restoring");
    void viewer.ready().then(() => document.documentElement.classList.remove("preview-pending"));
  });
}
start().catch((e) => {
  showLoadError($("loading"), e, "Could not load the map", "Reload to retry.", () => location.reload());
  console.error(e);
});
