// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * A zone switch needs only a few camera measurements from the HTML. The
 * catalog and all artwork, including this optional bitmap, stay on demand.
 */
import { screen, type Camera, type XY } from "./geo";
import type { Catalog } from "./viewer";

export type DiagramFrame = Pick<Catalog["geographic"], "levels" | "fitting" | "focus">;
type ImageBounds = { center: XY; size: XY; levels: number[]; tiled: number[] };
type Landing = { revision: string; geographic: ImageBounds; schematic?: ImageBounds & DiagramFrame };
export const landings: Record<string, Landing> = JSON.parse(document.getElementById("landings")!.textContent!);
const preview = document.getElementById("preview")!;

/** The inline directory pins all subsequent reads to one regional build.
 * An empty directory is also used by the standalone geographic viewer. */
export function zoneAsset(file: string) {
  const revision = landings[file.split("-")[0]]?.revision;
  return (revision ? "/atlas/" + revision : "") + "/zones/" + file;
}

function imagePath(id: string) {
  const suffix = document.documentElement.dataset.theme === "dark" ? "-dark" : "";
  return zoneAsset(id + suffix + ".webp");
}

// Reuse one hint across windows and regions. A late CSS background can cause
// WebKit to repaint the complete SVG layer during the first drag. Preload the
// active palette alongside the vectors without delaying them or the controls.
const margin = document.createElement("link");
margin.rel = "preload";
margin.as = "image";
margin.fetchPriority = "low";
export function preloadMargin(id: string) {
  const path = imagePath(id + "-margin");
  if (margin.getAttribute("href") === path) return;
  margin.href = path;
  if (!margin.isConnected) document.head.append(margin);
}

function requestImage(id: string) {
  const image = new Image();
  image.setAttribute("elementtiming", "destination");
  // Large overview bitmaps can exceed the compressed SVG. Keep bandwidth
  // and the render thread available for the interactive drawing and catalog.
  image.fetchPriority = "low";
  image.decoding = "async";
  image.onload = () => image.classList.add("loaded");
  image.src = imagePath(id);
  return image;
}

// A press starts the bitmap alongside the selected zone's data. Opening the
// menu or hovering a city never starts a download.
let pressed: { id: string; image: HTMLImageElement } | undefined;
export function pressPreview(id: string) {
  const image = requestImage(id);
  pressed = { id, image };
  // Decode off the rendering path when the network wins the race with click.
  // An unavailable preview leaves the normal loading status in place.
  void image.decode().catch(() => image.remove());
}

/** Keyboard activation can go straight to click. Recompute the target there
 * in case a resize changed the level after the press. Late image loads only
 * change their own detached element and cannot reveal an obsolete city. */
export function showPreview(id: string, bounds: ImageBounds, camera: Camera) {
  const image = pressed?.id === id ? pressed.image : requestImage(id);
  pressed = undefined;
  const [x, y] = screen(camera, bounds.center);
  const [w, h] = bounds.size.map((n) => n * camera.scale);
  Object.assign(image.style, { left: x - w / 2 + "px", top: y - h / 2 + "px", width: w + "px", height: h + "px" });
  preview.replaceChildren(image);
  return image;
}

export function clearPreview() {
  preview.replaceChildren();
}
