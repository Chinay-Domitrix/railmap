// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Search the complete catalog. A station can be hidden on the current sheet
 * or belong to a disabled network and still be a valid destination. */
import type { ZoneData } from "./geo";

export interface Destination {
  target: number | string;
  name: string;
  keys: string[];
  operator: string;
}

export type ResultGroup = { label: string; items: Destination[] };

/** Keep the operator and subway bullets in the accessible name so equal
 * station names remain distinguishable to keyboard and screen reader users. */
export function description(data: ZoneData, ids: string[]) {
  const names = [...new Set(ids.map((id) => data.networks.get(data.routes.get(id)!.network)!.name))];
  const subway = ids.filter((id) => id.startsWith("subway-")).map((id) => id.slice(7));
  return [...names, ...(subway.length ? [subway.join(" ")] : [])].join(" · ");
}

export function normalize(text: string) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f'’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/g, "$1")
    .replace(/\bstreet\b/g, "st")
    .replace(/\bavenue\b/g, "av")
    .replace(/\bsquare\b/g, "sq")
    .trim();
}

/** Normalize names once when the picker opens. Leave the original wording
 * intact for display. Numeric targets are station indices, strings are routes. */
export function searchIndex({ rail, labels, networks }: ZoneData) {
  const stations = rail.stations
    .map(({ name }, target) => ({
      target,
      name,
      operator: "",
      keys: [name, labels.labels[name], ...(labels.aliases?.[name] || [])].filter(Boolean).map(normalize)
    }))
    .filter((item) => rail.stations[item.target].routes.length);
  const lines = rail.routes.map(({ id, name, network }) => {
    const keys = [normalize(name)];
    if (network === "subway") {
      const code = normalize(id.slice(7));
      keys.push(code, code + " train", "subway " + code);
    }
    return { target: id, name, keys, operator: normalize(networks.get(network)!.name) };
  });
  const major = labels.major.slice(0, 8).flatMap((name) => stations.filter((item) => item.name === name));
  return { stations, lines, major };
}

/** Exact names and aliases precede prefixes, word starts and substrings.
 * Keep both categories reachable even for a common street number. */
export function search(index: ReturnType<typeof searchIndex>, term: string): ResultGroup[] {
  const query = normalize(term);
  if (!query) return [{ label: "Major stations", items: index.major }];

  function score(key: string) {
    if (key === query) return 0;
    if (key.startsWith(query)) return 1;
    if (key.includes(" " + query)) return 2;
    return key.includes(query) ? 3 : Infinity;
  }

  function matches(items: Destination[]) {
    return items
      .map((item) => ({
        item,
        rank: Math.min(...item.keys.map(score), score(item.operator) + 2)
      }))
      .filter(({ rank }) => Number.isFinite(rank))
      .sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length)
      .slice(0, 12);
  }
  const groups = [
    { label: "Stations", hits: matches(index.stations) },
    { label: "Lines", hits: matches(index.lines) }
  ];
  return groups
    .filter(({ hits }) => hits.length)
    .sort((a, b) => a.hits[0].rank - b.hits[0].rank)
    .map(({ label, hits }) => ({ label, items: hits.map(({ item }) => item) }));
}
