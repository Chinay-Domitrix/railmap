// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import type { ZoneData } from "./geo";

/** A profile is seven local days of 24 hourly flags. Multiple lines can
 * serve the same platform on different schedules, so the lookup is per call. */
export type Timetable = {
  profiles: number[][];
  routes: Record<string, Record<number, number>>;
};

export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function hourLabel(hour: number) {
  return (hour % 12 || 12) + (hour % 24 < 12 ? " AM" : " PM");
}

export function periodLabel(slot: number) {
  return weekdays[Math.floor(slot / 24)].slice(0, 3) + " · " + hourLabel(slot) + "–" + hourLabel(slot + 1);
}

/** Preserve station indices, the order of each branch and the original
 * alignment. Only the station calls and the set of available lines change.
 * This runs when the chosen hour changes, never on camera movement. */
export function scheduled(data: ZoneData, timetable: Timetable, slot: number): ZoneData {
  const day = Math.floor(slot / 24);
  const bit = 1 << (slot % 24);
  const active = timetable.profiles.map((profile) => Boolean(profile[day] & bit));
  const stations = data.rail.stations.map((station) => ({ ...station, routes: [] as string[] }));
  const routes = [];
  for (const route of data.rail.routes) {
    const calls = timetable.routes[route.id];
    if (!calls) continue;
    const stopSequences = route.stopSequences
      .map((sequence) => sequence.filter((i) => active[calls[i]]))
      .filter((sequence) => sequence.length);
    if (!stopSequences.length) continue;
    const variant = route.variants?.find((item) => item.slots.includes(slot));
    routes.push({ ...route, ...variant, stopSequences });
    for (const index of new Set(stopSequences.flat())) stations[index].routes.push(route.id);
  }
  return {
    ...data,
    rail: { ...data.rail, stations, routes },
    routes: new Map(routes.map((route) => [route.id, route]))
  };
}
