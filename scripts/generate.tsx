// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Compile each zone into static SVG sheets, a search index and two posters.
 * This is the only stage that needs every track vertex. For the viewer, keep
 * just the station records and route bounds used by search and framing.
 * Each zone has its own first paint, even before JavaScript loads.
 */
import { shortTurns, type Calendar } from "./short-turns";
import { measureFont } from "./measure-font";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { Diagram, type Art, type Paper } from "../src/diagram";
import { drawService } from "../src/service";
import { Cartography } from "../src/map";
import { poster } from "./poster";
import {
  bounds,
  project,
  type Rail,
  type Insets,
  type Zone,
  type Annotations,
  type Path,
  type ZoneData,
  type Camera,
  type XY
} from "../src/geo";
import { renderDirectory } from "./directory";
import { App, Header } from "../src/ui";
import type { Controls } from "../src/main";

const read = (file: string) => readFileSync("public/zones/" + file, "utf8");
const json = <T,>(file: string): T => JSON.parse(read(file));
const zones = json<Zone[]>("index.json");
const template = readFileSync("dist/index.html", "utf8");
const regions = [];
mkdirSync("dist/downloads", { recursive: true });
const font = readFileSync("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2").toString(
  "base64"
);
const out = "dist/zones/";
mkdirSync(out, { recursive: true });
const save = (name: string, body: string) => writeFileSync(out + name, body);
save("index.json", JSON.stringify(zones));
// Native pixels per world unit. Geographic maps need additional scales
// because the schematic expands densely spaced stations.
const overview = [245, 390, 555, 700, 1030, 1650, 2700, 4400];
for (const zone of zones) {
  // Project a fresh copy once. The zone boundary and geographic place
  // names stay in degrees until Cartography projects them for drawing.
  const rail = json<Rail>(zone.rail);
  regions.push({ zone, networks: rail.networks, stations: rail.stations.length });
  rail.routes.forEach((r) => (r.paths = r.paths.map((p) => p.map(project))));
  rail.stations.forEach((s) => (s.xy = project(s.xy)));
  const data: ZoneData = {
    zone,
    rail,
    labels: json<Annotations>(zone.annotations),
    coast: json<Path[][]>(zone.coast).map((poly) => poly.map((r) => r.map(project))),
    networks: new Map(rail.networks.map((n) => [n.id, n])),
    routes: new Map(rail.routes.map((r) => [r.id, r]))
  };
  const paper = zone.paper ? json<Paper>(zone.paper) : undefined;
  const measure = await measureFont(font, [
    ...rail.stations.map((s) => s.name),
    ...Object.values(data.labels.labels),
    ...Object.values(data.labels.compact ?? {}),
    ...data.labels.places.map((p) => p[0]),
    ...data.labels.water.map((p) => p[0]),
    ...(data.labels.badges ?? []).map((p) => p[1]),
    ...(paper?.names ?? []).map((p) => p[0]),
    ...(paper?.waterNames ?? []).map((p) => p[0]),
    "State St",
    "Secaucus"
  ]);
  const diagram = zone.diagram && paper ? new Diagram(data, json<Art>(zone.diagram), paper, measure) : undefined;
  // Keep the same branch colors when the user switches projections.
  const colored = rail.routes.map((r) => ({
    ...r,
    color: diagram?.data.routes.get(r.id)?.color ?? r.color
  }));
  const geo = new Cartography(
    diagram
      ? {
          ...data,
          networks: diagram.data.networks,
          trunks: diagram.data.trunks,
          rail: { ...rail, networks: diagram.data.rail.networks, routes: colored },
          routes: new Map(colored.map((r) => [r.id, r]))
        }
      : data,
    measure,
    zone.borders ? json<Path[]>(zone.borders).map((line) => line.map(project)) : []
  );
  const view = { visible: new Set(data.networks.keys()), showNames: true };
  const source = read(zone.sourceNotes);
  const initial = diagram ?? geo;
  // Compute walking connections once in projected coordinates. The viewer
  // only has to check service membership for this small set of candidates.
  const nearby = rail.stations.map(({ xy: [x, y] }, i) =>
    rail.stations.flatMap((station, j) =>
      i !== j && Math.hypot(x - station.xy[0], y - station.xy[1]) <= 0.0039 ? [j] : []
    )
  );
  const calendar = zone.timetable ? json<Calendar>(zone.timetable) : undefined;
  const index: Record<string, unknown> = {
    source,
    labels: data.labels,
    nearby,
    timetable: calendar && { profiles: calendar.profiles, routes: calendar.routes }
  };
  for (const atlas of diagram ? [diagram, geo] : [geo]) {
    const type = atlas.data.schematic ? "schematic" : "geographic";
    const d = atlas.data;
    const limit = atlas instanceof Diagram ? atlas.limits : bounds(zone.boundary.map(project));
    const [l, t, r, b] = limit;
    const center: XY = [(l + r) / 2, (t + b) / 2];
    const extent: XY = [r - l + 0.9, b - t + 0.8];
    // The client needs route bounds to frame a line. All track and coast vertices stay here.
    // Route order also pairs each source route with the corresponding
    // margins record below. Station order is shared with bookmarked IDs.
    // Build every distinct service extent once. The slim catalog shares
    // each margins object with the render pass below until it is serialized.
    const groups = d.rail.routes.map((route) =>
      [{ route, slots: [] as number[] }, ...shortTurns(d, route, calendar)].map(({ route, slots }) => {
        const [x, y, u, v] = bounds(route.paths.flat());
        return {
          route,
          slots,
          frame: {
            artwork: route.id,
            paths: [
              [
                [x, y],
                [u, v]
              ]
            ] as Path[],
            margins: {} as Record<number, Insets>
          }
        };
      })
    );
    const drawings = groups.flat();
    const slim = {
      ...d.rail,
      stations: d.rail.stations.map(({ xy, name, routes }) => ({ xy, name, routes })),
      routes: groups.map(([full, ...turns]) => {
        const { paths, margins } = full.frame;
        const variants = turns.map(({ frame, slots }) => ({ ...frame, slots }));
        return { ...full.route, paths, margins, variants };
      })
    };
    // A block between trolley stops can be shorter than a single station
    // name. Keep the usual scale ratio so the last sheet is reachable on
    // phones, where the camera stops at 75% of the final native scale.
    const levels = d.schematic ? [...overview] : [...overview, 7200, 11800];
    // A phone fits Cuba at about 30 pixels per degree of longitude. Provide
    // native overviews so the browser does not shrink city-scale text to 2px.
    // The schematic compresses long distances and needs only one extra step.
    if (zone.width > 6) levels.unshift(...(d.schematic ? [145] : [32, 52, 85, 145]));
    if (zone.streetDetail) levels.push(...(d.schematic ? [7200] : [19400, 31800]));
    const { size, svg: posterSvg } = poster(atlas, center, [r - l, b - t], font);
    index[type] = {
      posterSize: size,
      levels,
      rail: slim,
      limit,
      center,
      extent,
      focus: atlas instanceof Diagram ? atlas.focus : undefined
    };
    // Full-network exports are static assets. No client encoder or API for the default download.
    writeFileSync("dist/downloads/railmap-" + zone.id + "-" + type + ".svg", posterSvg);
    // Bundle a service's levels together. Choosing a line costs one small
    // request, and zooming it needs no additional foreground downloads.
    const services = new Map(drawings.map(({ route }) => [route.id, {} as Record<number, string>]));
    for (const scale of levels) {
      const cam: Camera = {
        center,
        scale,
        width: Math.ceil(extent[0] * scale),
        height: Math.ceil(extent[1] * scale)
      };
      for (const { route, frame } of drawings) {
        const { markup, margins } = drawService(d, route, cam, measure);
        services.get(route.id)![scale] = markup;
        frame.margins[scale] = margins;
      }
      const scene = atlas.draw(cam);
      const mapped = scene
        .replace("<svg ", `<svg data-sheet="${zone.id}-${type}-${scale}" `)
        .replace(/data-net="([^"]+)"/g, (_, keys) => `data-net="${[...new Set(keys.split(" "))].join(" ")}"`);
      save(`${zone.id}-${type}-${scale}.svg`, mapped);
      // Ship one useful view before JS runs. The embedded SVG retains
      // its native sheet ID so Viewer can reuse it at other camera scales.
      if (atlas === initial && scale === 555) {
        const start: Camera = {
          width: 1440,
          height: 828,
          center: [center[0] - 120 / scale, center[1]],
          scale
        };
        // Only read-only presentation props are consulted during static rendering.
        const ctrl = {
          state: {
            data: d,
            posterSize: size,
            nearby,
            cam: start,
            view,
            zones,
            expanded: true,
            sources: source,
            canSwitch: !!diagram,
            canZoomIn: true,
            canZoomOut: true
          }
        } as Controls;
        const svg = mapped
          .replace(/viewBox="[^"]+"/, `viewBox="${(cam.width - 1440) / 2 - 120} ${(cam.height - 828) / 2} 1440 828"`)
          .replace(/width="[^"]+" height="[^"]+"/, 'width="100%" height="100%"');
        const body = template
          .replace(/<title>[^<]*<\/title>/, () => renderToString(<title>{`Railmap — ${zone.name}`}</title>))
          .replace("<html ", `<html data-preview-zone="${zone.id}" data-preview-view="${type}" `)
          .replace(
            '<header id="header"></header>',
            () => '<header id="header">' + renderToString(<Header ctrl={ctrl} />) + "</header>"
          )
          .replace(
            '<div id="controls"></div>',
            () => '<div id="controls">' + renderToString(<App ctrl={ctrl} />) + "</div>"
          )
          .replace(/<div\b[^>]*\bid="map"[^>]*>/, (start) => start + svg)
          .replace('<div id="loading"', '<div hidden id="loading"')
          .replace("<main>", d.schematic ? '<main class="schematic">' : "<main>")
          .replace('<div id="north"', d.schematic ? '<div hidden id="north"' : '<div id="north"');
        if (!body.includes(svg)) throw new Error("Could not embed the first map in index.html");
        const folder = "dist/map/" + zone.id;
        mkdirSync(folder, { recursive: true });
        writeFileSync(folder + "/index.html", body);
      }
    }
    for (const [id, layers] of services) {
      // These are static vector images. Keep one named symbol per sheet so
      // the viewer can insert just the visible level, including in exports.
      const symbols = levels.map((level) => `<symbol id="level-${level}">${layers[level]}</symbol>`);
      save(`${zone.id}-${type}-line-${id}.svg`, `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join("")}</svg>`);
    }
  }
  save(zone.id + "-index.json", JSON.stringify(index));
}

export const directory = renderDirectory(regions);
export const regionIds = zones.map((zone) => zone.id);
