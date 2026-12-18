// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { periodLabel } from "./timetable";
import { borderSymbol } from "./borders";
import { esc, scaleBar, type ZoneData } from "./geo";
import type { Snapshot } from "./export";

/** Keep attribution legible in raster copies, including when the map key is hidden. */
export function osmAttribution(bottom: number) {
  return `<g transform="translate(0 ${bottom - 15})"><rect width="285" height="15" fill="white"/><text x="20" y="10" font-weight="450" font-size="9" fill="#506072">© OpenStreetMap contributors · ODbL · osm.org/copyright</text></g>`;
}

/**
 * Use up to four distinct service colors in both the layer picker and the exported key.
 * The subway uses one network swatch because a sample would omit most trunk colors.
 */
export function swatches(data: ZoneData, id: string) {
  const colors = [
    ...new Set(data.rail.routes.filter((r) => r.network === id && r.color && id !== "subway").map((r) => r.color!))
  ].slice(0, 4);
  return colors.length ? colors : [data.networks.get(id)!.color];
}

/**
 * Build a legend for the visible operators. The returned SVG group is
 * already translated below the map. Add its height once to the outer SVG
 * and leave the map's viewBox unchanged. Only geographic exports have a scale.
 */
export function footer({ cam, data, view, heading }: Pick<Snapshot, "cam" | "data" | "view"> & { heading?: string }) {
  const width = cam.width;
  const nets = data.rail.networks.filter(
    (n) => view.visible.has(n.id) && data.rail.routes.some((r) => r.network === n.id)
  );
  const scale = scaleBar(cam);
  const cols = Math.max(1, Math.floor((width - 30) / 185));
  const name = view.highlight
    ? data.routes.get(view.highlight)!.name
    : data.schematic
      ? "Passenger rail schematic"
      : "Passenger rail";
  const stamp = view.hour === undefined ? "" : periodLabel(view.hour) + " " + esc(data.zone.localTime) + " · ";
  const title = heading ?? data.zone.name + (width > 560 ? " · " + name : "");
  const sx = width - scale.length - 24;
  const caption = data.schematic
    ? '<text x="' + (width - 24) + '" y="29" text-anchor="end" font-size="11">Not to scale</text>'
    : `<g transform="translate(${sx} 32)"><path d="M0 -5 V0 H${scale.length} V-5" fill="none" stroke="#142238" stroke-width="1.7"/><text y="-9">${scale.label}</text></g>`;
  const entries = nets.map((n) => {
    const colors = swatches(data, n.id);
    const bars = colors
      .map(
        (col, j) =>
          `<path d="M${(j * 25) / colors.length} 0H${((j + 1) * 25) / colors.length}" stroke="${col}" stroke-width="4"/>`
      )
      .join("");
    return { name: n.name, mark: `${bars}<circle cx="12" r="4" fill="white" stroke="${colors[0]}" stroke-width="2"/>` };
  });
  if (data.zone.borders) entries.push({ name: "State border", mark: borderSymbol("M0 0H25") });
  const dateBaseline = 73 + Math.ceil(entries.length / cols) * 22;
  const height = dateBaseline + (data.zone.openStreetMap ? 21 : 9);
  const credit = data.zone.openStreetMap ? osmAttribution(height) : "";
  const labels = entries
    .map(({ name, mark }, i) => {
      const x = 20 + ((i % cols) * (width - 28)) / cols,
        y = 61 + Math.floor(i / cols) * 22;
      return `<g transform="translate(${x} ${y})">${mark}<text x="33" y="4">${esc(name)}</text></g>`;
    })
    .join("");
  return {
    height,
    content: `<g transform="translate(0 ${cam.height})" font-size="12" font-weight="550" fill="#142238"><rect width="${width}" height="${height}" fill="white"/><path d="M0 0H${width}" stroke="#cad5dc"/><text x="20" y="30" font-size="16" font-weight="730">${esc(title)}</text>${caption}${labels}<text x="20" y="${dateBaseline}" font-weight="450" font-size="9" fill="#506072">${stamp}${esc(data.rail.date)} · Railmap${data.zone.id === "ny" && !stamp ? " · Newark AirTrain © OpenStreetMap contributors" : ""}</text>${credit}</g>`
  };
}
