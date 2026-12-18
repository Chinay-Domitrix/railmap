// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Choose the amount of route detail *before* ordering or offsetting lines.
 *
 * All dimensions are CSS pixels at the sheet's native scale. At smaller
 * scales, group routes by family or network to preserve the minimum stripe
 * width as the number of services on a corridor increases.
 * Every band carries all its service IDs for search, clicks and highlighting.
 */
import type { ZoneData } from "./geo";
import type { Band } from "./line-order";

const overviewCapacity = 3;

function serviceColor(data: ZoneData, id: string, scale: number) {
  const route = data.routes.get(id)!;
  const operator = data.networks.get(route.network)!;
  if (route.network === "subway" && scale < (data.schematic ? 1450 : 2600)) {
    return data.schematic ? "#798496" : operator.color;
  }
  // Short urban services remain identifiable across forks even at the
  // regional scales. The stripe budget still applies to crowded corridors.
  if (!data.schematic && scale < 950 && route.network !== "metro" && route.network !== "path") return operator.color;
  return route.color || operator.color;
}

/** Never merge different operators, even if their displayed colors match. */
export function displayBands(services: string[], data: ZoneData, scale: number, print: boolean): Band[] {
  // A printed sheet never changes zoom. Preserve even the services sharing
  // a color, so the number of stripes stays constant as a train passes a fork.
  if (print)
    return services.map((id) => ({
      network: data.routes.get(id)!.network,
      color: serviceColor(data, id, Infinity),
      ids: [id]
    }));
  const localScale = data.schematic ? scale : scale / 2.4;
  const capacity = localScale < 480 ? overviewCapacity : localScale < 1450 ? 4 : localScale < 2300 ? 7 : Infinity;
  // The diagram budgets the whole run. On the geographic map, a brief
  // overlap with another operator must not collapse the existing stripes.
  const groups = new Map<string, string[]>();
  for (const id of services) {
    const network = data.routes.get(id)!.network;
    // PATH shares its short Newport approach with Hudson-Bergen Light Rail.
    // Budget the two operators separately there to keep the colors continuous.
    const key = data.schematic && network !== "path" ? "diagram" : network;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(id);
  }
  return [...groups.values()].flatMap((ids) => fitBands(ids, data, scale, capacity));
}

/** Preserve individual colors as long as they fit, then try route families. */
function fitBands(services: string[], data: ZoneData, scale: number, capacity: number) {
  function group(colorFor: (id: string) => string) {
    const grouped = new Map<string, Band>();
    for (const id of services) {
      const { network } = data.routes.get(id)!;
      const color = colorFor(id);
      const key = network + "/" + color;
      if (!grouped.has(key)) grouped.set(key, { network, color, ids: [] });
      grouped.get(key)!.ids.push(id);
    }
    return [...grouped.values()];
  }
  const full = group((id) => serviceColor(data, id, scale));
  if (full.length <= capacity || !data.trunks) return full;
  // At the widest zooms, use the same operator grouping on every crowded
  // approach. An intermediate family stripe could otherwise have to cross
  // another operator to reach its single outgoing stripe at the next fork.
  if (capacity > overviewCapacity) {
    const families = group((id) => serviceColor(data, data.trunks?.[id] ?? id, scale));
    if (families.length <= capacity) return families;
  }
  return group((id) => data.networks.get(data.routes.get(id)!.network)!.color);
}

/**
 * Size one cross-section in sheet pixels. bar is the width of one stripe,
 * pitch is the distance between stripe centers and span includes the outer
 * half-strokes. The same dimensions drive lane offsets and platform lengths.
 */
export function lineDimensions(bands: Band[], scale: number, schematic: boolean, print: boolean) {
  const factor = Math.max(0.62, Math.min(schematic ? 1.32 : 1.22, Math.sqrt(scale / (schematic ? 1000 : 1150))));
  const subway = bands.every((band) => band.network === "subway");
  const light = bands.every((band) => ["light", "air", "sir"].includes(band.network));
  if (print && bands.length > 1) {
    const bar = subway ? 3 : 3.5;
    const pitch = bar + 1.25;
    return { bar, pitch, span: pitch * (bands.length - 1) + bar };
  }
  const overview = scale < (schematic ? 1450 : 2600);
  const singleWidth = subway ? (overview ? 1.3 : 2.65) : light ? 3.2 : 4.15;
  if (bands.length === 1) {
    const width = singleWidth * factor;
    return { bar: width, pitch: width, span: width };
  }
  // A light separator keeps neighboring hues distinct, including diagonal
  // strokes on a 1x display. Never shrink a stripe to make room for another.
  const bar = subway
    ? Math.max(2.1, 2.15 * factor)
    : Math.max(2.5, Math.min(schematic && bands.length <= 7 ? 3.32 : 2.95, 2.85 * factor));
  const separator = factor < 1 ? 0.8 : 0.95;
  const pitch = bar + separator;
  return { bar, pitch, span: pitch * (bands.length - 1) + bar };
}
