// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { readAsset } from "./assets";
import { zoneAsset } from "./preview";
import type { Rail, Route, XY } from "./geo";
import type { Catalog } from "./viewer";
import type { Timetable } from "./timetable";

/** The two cameras refer to the same station and service IDs. Keep a single
 * copy of their descriptions, memberships and ordered stops on the wire. */
type Frame = [Route["paths"], Route["margins"]];
type Coordinates = Omit<Catalog["geographic"], "rail"> & { rail: { stations: XY[]; routes: Frame[] } };
type Index = Omit<Catalog, "geographic" | "schematic"> & {
  rail: Rail;
  geographic: Coordinates;
  schematic?: Coordinates;
};

function expand(shared: Rail, projection: Coordinates) {
  const { rail, ...settings } = projection;
  const stations = shared.stations.map((station, i) => ({ ...station, xy: rail.stations[i] }));
  const routes = shared.routes.map((route, i) => {
    const [paths, margins] = rail.routes[i];
    return { ...route, paths, margins };
  });
  return { ...settings, rail: { ...shared, stations, routes } };
}

export function expandIndex(index: Index): Catalog {
  const { rail, geographic, schematic, ...metadata } = index;
  return { ...metadata, geographic: expand(rail, geographic), schematic: schematic && expand(rail, schematic) };
}

type Schedule = { timetable: Timetable; geographic: Route["variants"][]; schematic: Route["variants"][] };
const pending = new Map<string, Promise<Schedule>>();

/** Timed bookmarks start this request alongside the index. Ordinary map
 * visits need neither the weekly calls nor the frames of short turns. */
export function readHours(id: string) {
  let request = pending.get(id);
  if (!request) {
    request = readAsset(zoneAsset(id + "-hours.json"), async (response) => {
      const schedule: Schedule = await response.json();
      if (!schedule.timetable?.profiles || !schedule.geographic) throw Error("Missing schedule");
      return schedule;
    }).finally(() => pending.delete(id));
    pending.set(id, request);
  }
  return request;
}

export function applyHours(catalog: Catalog, hours: Schedule) {
  for (const mode of ["geographic", "schematic"] as const) {
    catalog[mode]?.rail.routes.forEach((route, i) => {
      route.variants = hours[mode][i];
    });
  }
  catalog.timetable = hours.timetable;
}
