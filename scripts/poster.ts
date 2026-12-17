// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Build the full-network print master, independent of interactive zoom levels.
 * One native pixel here is one output pixel in every raster format. A zone
 * can give dense stations a second panel with its own Mercator scale.
 */
import type { Diagram } from "../src/diagram";
import type { Cartography } from "../src/map";
import { esc, project, screen, type Camera, type XY } from "../src/geo";
import { footer } from "../src/key";

type Atlas = Diagram | Cartography;
const insetMargin = 40;

/** The key is typeset at reading distance. Scale its camera too, so the
 * distance bar still measures the correct number of miles on the printed sheet. */
function panel(atlas: Atlas, cam: Camera, offset: number, heading: string, guide = "") {
  const data = atlas.data;
  const factor = data.schematic ? 6 : 4;
  const key = footer({
    cam: { ...cam, width: cam.width / factor, height: cam.height / factor, scale: cam.scale / factor },
    view: { visible: new Set(data.networks.keys()), showNames: true },
    data,
    heading
  });
  // Retain the station and service identifiers on the painted artwork.
  // Interactive hit targets have no place in a standalone file.
  const art = atlas.draw(cam, guide).replace(/<g id="targets">.*?<\/g>/, "");
  const content = `<g transform="translate(${offset} 0)">${art}<g transform="scale(${factor})">${key.content}</g></g>`;
  return { content, height: cam.height + factor * key.height };
}

/** Match the dashed locator to the inner station area of the enlargement.
 * Keep a narrow bleed around it on the city panel for symbols and labels. */
function locator(region: Camera, detail: Camera) {
  const [x, y] = screen(region, detail.center);
  const k = region.scale / detail.scale;
  const w = (detail.width - 2 * insetMargin) * k;
  const h = (detail.height - 2 * insetMargin) * k;
  return `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" fill="none" stroke="#405474" stroke-width="4" stroke-dasharray="18 10"/>`;
}

/** Assign a platform to just one key and one collision grid. Both panels
 * draw complete corridors so a route can be traced across the inset edge. */
export function poster(atlas: Atlas, center: XY, span: XY, font: string) {
  const { zone, schematic } = atlas.data;
  const detail = schematic ? undefined : zone.detail;
  const scale = schematic ? 7800 : (zone.posterScale ?? 2600);
  const width = Math.ceil(span[0] * scale + 190);
  const height = Math.max(Math.ceil(span[1] * scale + 140), detail?.height ?? 0);
  const city = detail && { ...detail, center: project(detail.center) };
  function enlarged(point: XY) {
    if (!city) return false;
    const [x, y] = screen(city, point);
    return x > insetMargin && x < city.width - insetMargin && y > insetMargin && y < city.height - insetMargin;
  }
  const region = { width, height, scale, center, printStation: (point: XY) => !enlarged(point) };
  const title = zone.name + (schematic ? " · Passenger rail schematic" : " · Regional rail map");
  const main = panel(atlas, region, 0, title, city ? locator(region, city) : "");
  let art = main.content;
  let total = main.height;
  const across = width + (city?.width ?? 0);
  if (city) {
    const inset = panel(atlas, { ...city, printStation: enlarged }, width, city.name + " · Detail");
    total = Math.max(total, inset.height);
    art += inset.content + `<path d="M${width} 0V${total}" stroke="#cad5dc" stroke-width="6"/>`;
  }
  const size: XY = [across, total];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${across}" height="${total}" viewBox="0 0 ${across} ${total}" font-family="Inter,Arial,sans-serif">
    <title>${esc(title)}</title>
    <style>@font-face{font-family:Inter;font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${font}) format('woff2')}</style>
    <rect width="100%" height="100%" fill="white"/>${art}</svg>`;
  return { size, svg };
}
