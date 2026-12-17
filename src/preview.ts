// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * A zone switch needs only a few camera measurements from the HTML. The
 * catalog and all artwork, including this optional bitmap, stay on demand.
 */
import { screen, type Camera, type XY } from "./geo";
import type { Catalog } from "./viewer";

export type DiagramFrame = Pick<Catalog["geographic"], "levels" | "fitting" | "focus">;
type ImageBounds = { center: XY; size: XY; levels: number[] };
type Landing = { geographic: ImageBounds; schematic?: ImageBounds & DiagramFrame };
export const landings: Record<string, Landing> = JSON.parse(document.getElementById("landings")!.textContent!);
const preview = document.getElementById("preview")!;

function requestImage(id: string) {
  const image = new Image();
  image.setAttribute("elementtiming", "destination");
  image.fetchPriority = "high";
  image.decoding = "sync";
  image.onload = () => image.classList.add("loaded");
  image.src = "/zones/" + id + ".webp";
  return image;
}

// A press starts just one bitmap. Hovering, opening the menu and scrolling
// past a city never fetch its catalog or SVG. A canceled press cannot navigate.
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
