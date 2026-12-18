# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Compile the cached GTFS archives into public/zones/ny-rail.json.

Keep three kinds of order separate. The feed traversal determines station
indices used by links. GTFS stop_sequence determines how the sidebar reads.
Shape vertices describe the map and can run in either travel direction.

Run this file before diagram.py when refreshing a zone. It reads local ZIPs
and replaces the geographic snapshot. A normal site build uses that snapshot
directly. All distances in this importer are planar differences in degrees.
"""

import csv
import io
import json
import re
import zipfile
from collections import Counter, defaultdict
from datetime import date
from itertools import groupby
from typing import NotRequired, TypedDict

import shapely as g
from alignment import align
from fetch import RAW
from shapely.ops import substring
from stop_order import ordered_sections

OUT = RAW.parents[1] / "public/zones"
networks = [
    ("amtrak", "Amtrak", "#dc3647"),
    ("njt", "NJ Transit", "#e88016"),
    ("mnr", "Metro-North Railroad", "#008d69"),
    ("lirr", "Long Island Rail Road", "#2065ce"),
    ("path", "PATH", "#8b46c1"),
    ("subway", "NYC Subway", "#505c73"),
    ("sir", "Staten Island Railway", "#078da9"),
    ("light", "NJ Transit Light Rail", "#c44586"),
    ("air", "AirTrain", "#936237"),
]


class Route(TypedDict):
    """Service metadata before paths and ordered sections are attached at export."""

    id: str
    network: str
    name: str
    color: NotRequired[str]
    note: NotRequired[str]
    approximate: NotRequired[bool]
    continuations: NotRequired[list[dict[str, int]]]


# Prefix each route ID with its feed key to prevent collisions across feeds.
# Unrelated platforms can share a name, so names alone cannot identify a stop.
routes: dict[str, Route] = {}
stations = {}
# Keep geometry independent of calling patterns. A local and an express
# trip can share a shape while serving different sets of stations.
shapes = defaultdict(list)
patterns: dict[str, Counter[tuple[str, tuple[str, ...]]]] = defaultdict(Counter)
# An intercity train can call at the edge of the atlas and carry on. Keep
# boundary codes separate from the last passenger stop until IDs are stable.
amtrak_limits = {"POU", "NHV", "TRE"}
through_stops: dict[str, set[str]] = defaultdict(set)
aliases = {
    "New York Penn Station": "Penn Station",
    "Newark Penn Station": "Newark Penn",
    "Newark": "Newark Penn",
    "Penn Station Light Rail Departure": "Newark Penn",
    "Penn Station Light Rail Arrival": "Newark Penn",
    "Newark Broad St": "Newark Broad St",
    "Broad Street": "Newark Broad St",
    "Hoboken Terminal": "Hoboken",
    "Secaucus Lower Level": "Secaucus Junction",
    "Secaucus Upper Level": "Secaucus Junction",
    "Newark Airport Railroad Station": "Newark Liberty Airport",
    "Princeton Jct.": "Princeton Junction",
    "Trenton Transit Center": "Trenton",
    "Edison Station": "Edison",
    "Meadowlands Rail Station": "Meadowlands",
    "Jamaica Station-Station D": "Jamaica",
    "Lefferts Blvd.-Station B": "Lefferts Blvd",
    "Howard Beach-Station A": "Howard Beach–JFK Airport",
    "Federal Circle-Station C": "Federal Circle",
    "Grand Central": "Grand Central",
    "Harlem-125 St": "Harlem–125 St",
    "Middletown Nj": "Middletown NJ",
    "Middletown Ny": "Middletown NY",
    "Hohokus": "Ho-Ho-Kus",
    "Msu": "Montclair State University",
    "Wayne/Route 23 Transit Center [Rr]": "Wayne–Route 23",
    "Mlk Drive": "MLK Drive",
    "Flushing Main Street": "Flushing Main St",
    "Njpac/Centre Street": "NJPAC/Centre Street",
    "Frank R Lautenberg Secaucus Upper Level": "Secaucus Junction",
}
amtrak_names = {
    "NYP": "Penn Station",
    "NWK": "Newark Penn",
    "TRE": "Trenton",
    "EWR": "Newark Liberty Airport",
    "MET": "Metropark",
    "NBK": "New Brunswick",
    "PJC": "Princeton Junction",
    "BRP": "Bridgeport",
    "NRO": "New Rochelle",
    "NHV": "New Haven",
    "POU": "Poughkeepsie",
    "CRT": "Croton-Harmon",
    "STM": "Stamford",
    "YNY": "Yonkers",
}
path_names = {
    "ATW": "Journal Square – 33rd St via Hoboken",
    "BLU": "Hoboken – 33rd St",
    "GRE": "Hoboken – World Trade Center",
    "RED": "Newark – World Trade Center",
    "YEL": "Journal Square – 33rd St",
}


def place(name, xy, line, code=None):
    """Merge nearby directional platforms while retaining distinct subway IDs.

    Station order determines the numeric IDs used by the diagram and links.
    Combining records here also combines the services shown in station cards.
    """
    for old in stations.get(name, []):
        distance = g.distance(g.Point(old["xy"]), g.Point(xy))
        # Nearby subway stops with identical street names can be separate stations.
        if (
            line.startswith("subway-")
            and any(x.startswith("subway-") for x in old["routes"])
            and code not in old.get("codes", set())
        ):
            continue
        if distance < 0.004:
            old["routes"].add(line)
            if code:
                old.setdefault("codes", set()).add(code)
            return
    stations.setdefault(name, []).append({"name": name, "xy": xy, "routes": {line}, "codes": {code} if code else set()})


def simplify(lines):
    """Keep long representative paths plus branches with novel vertices.

    GTFS may repeat the same shape for many trips in either direction.
    Compare rounded vertices before simplifying to preserve uncommon branches.
    """
    seen = set()
    result = []
    for line in sorted(lines, key=lambda l: -l.length):
        if line.length < 0.0001:
            continue
        keys = {(round(x, 3), round(y, 3)) for x, y in line.coords}
        if seen and len(keys - seen) < max(2, len(keys) * 0.025):
            continue
        seen |= keys
        result.append([[round(x, 5), round(y, 5)] for x, y in line.simplify(0.00018).coords])
    return result


def clip_amtrak(line, anchors, stops):
    """Trim a through shape to its outermost nearby coverage anchors.

    Distances along the shape work in either travel direction. A boundary
    station can delimit track even when a train skips it. This operation
    never adds stops to a trip. Return None for a point or a missing span.
    """
    cuts = []
    for code in anchors | amtrak_limits:
        stop = stops[code]
        point = g.Point(float(stop["stop_lon"]), float(stop["stop_lat"]))
        if line.distance(point) < 0.008:
            cuts.append(line.project(point))
    if len(cuts) < 2:
        return None
    segment = substring(line, min(cuts), max(cuts))
    return segment if segment.geom_type == "LineString" else None


def read_feed(key):
    """Join routes, trips, stop times, stops and shapes from one GTFS archive.

    The result records service membership. Trip counts and timestamps do
    not become frequencies, and calendar exceptions are not live status.
    """
    z = zipfile.ZipFile(RAW / (key + ".zip"))

    def read(table):
        """Stream one table, accepting archives with a UTF-8 byte order mark."""
        yield from csv.DictReader(io.TextIOWrapper(z.open(table + ".txt"), encoding="utf-8-sig"))

    # Map raw route IDs to public service IDs before reading trips. This
    # also consolidates NJ Transit variants and separates light rail layers.
    by_id = {}
    for r in read("routes"):
        code, name = r["route_id"], r["route_long_name"]
        network = key
        if key == "njt":
            if code in ["1", "17"]:
                continue  # Atlantic City and River Line are outside this zone
            if r["route_type"] == "0":
                network = "light"
            code = {"3": "2", "12": "11"}.get(code, code)
        elif key == "path":
            name = path_names[code]
        elif key == "jfk":
            network, name = "air", "AirTrain JFK · " + name
        elif key == "amtrak":
            if r["route_type"] != "2":
                continue
        elif key == "subway":
            if code == "SI":
                network = "sir"
            else:
                name = code + " · " + name
        uid = key + "-" + code
        by_id[r["route_id"]] = uid
        routes[uid] = {"id": uid, "network": network, "name": name}
        # A network swatch cannot distinguish services that share tracks.
        # The two Journal Square variants intentionally share the feed color.
        if network in {"subway", "path"} and r.get("route_color"):
            routes[uid]["color"] = "#" + r["route_color"]
    trips = {
        r["trip_id"]: (by_id[r["route_id"]], r["shape_id"], r.get("direction_id", ""))
        for r in read("trips")
        if r["route_id"] in by_id
    }
    stops = {r["stop_id"]: r for r in read("stops")}
    # members answers "who stops here?" while calls retains each trip's
    # sequence. Keep Amtrak's original codes in served for boundary clipping.
    members = defaultdict(set)
    served = defaultdict(set)
    calls = defaultdict(list)
    full_trip = defaultdict(list)
    for r in read("stop_times"):
        tid = r["trip_id"]
        if tid not in trips:
            continue
        uid, _, _ = trips[tid]
        stop = r["stop_id"]
        if key == "amtrak":
            full_trip[tid].append((int(r["stop_sequence"]), stop))
            if stop not in amtrak_names:
                continue
            served[tid].add(stop)
        stop = stops[stop].get("parent_station") or stop
        members[stop].add(uid)
        calls[tid].append((int(r["stop_sequence"]), key + "-" + stop))
    # A qualifying Amtrak trip has Penn Station and a second in-zone stop.
    # Count repeated patterns for branch ranking, independent of shape reuse.
    valid = defaultdict(Counter)
    for tid, (uid, sid, direction) in trips.items():
        if key == "amtrak" and ("NYP" not in served[tid] or len(served[tid]) < 2):
            continue
        # Only an interior call in the untrimmed timetable proves the train
        # goes farther. Reversed trips and short turns share the same route.
        if key == "amtrak":
            interior = {code for _, code in sorted(full_trip[tid])[1:-1]}
            through_stops[uid].update(interior & amtrak_limits)
        sequence = tuple(code for _, code in sorted(calls[tid]))
        patterns[uid][direction, sequence] += 1
        if sid:
            valid[uid][sid] += 1
    for stop, lines in members.items():
        r = stops[stop]
        name = r["stop_name"].strip()
        if name in (
            "Terminal 2",
            "Hillside Facility",
            "Highbridge Yard",
            "Springdale MW Facility",
        ):
            continue
        if key == "njt":
            name = re.sub(r" (LIGHT RAIL STA(TION)?|HBLR STATION)$", "", name).title()
            name = re.sub(r"(\d)(St|Th|Nd|Rd)\b", lambda m: m[0].lower(), name)
        if key == "amtrak":
            name = amtrak_names[stop]
        elif key != "subway":
            name = aliases.get(name, name)
        if key == "jfk" and name.startswith("Terminal"):
            name = "JFK " + name
        xy = [round(float(r["stop_lon"]), 6), round(float(r["stop_lat"]), 6)]
        for uid in sorted(lines):
            if uid in valid:
                place(name, xy, uid, key + "-" + stop)
    # Load only referenced shapes. shape_pt_sequence orders geometry and
    # has no direct correspondence to the stop_sequence values above.
    points = defaultdict(list)
    wanted = {s for ids in valid.values() for s in ids}
    for r in read("shapes"):
        sid = r["shape_id"]
        if sid in wanted:
            points[sid].append(
                (
                    int(r["shape_pt_sequence"]),
                    float(r["shape_pt_lon"]),
                    float(r["shape_pt_lat"]),
                )
            )
    track = {sid: g.LineString([(x, y) for _, x, y in sorted(pts)]) for sid, pts in points.items() if len(pts) > 1}
    for uid, ids in valid.items():
        candidates = []
        for sid in ids:
            if sid not in track:
                continue
            line = track[sid]
            if key == "amtrak":
                anchors = set.union(*(served[t] for t in served if trips[t][:2] == (uid, sid)))
                line = clip_amtrak(line, anchors, stops)
                if line is None:
                    continue
            candidates.append(line)
        shapes[uid] = simplify(candidates)
    print(
        key,
        len(members),
        "station records",
        sum(len(shapes[x]) for x in valid),
        "paths",
        flush=True,
    )


# Preserve this order across refreshes. First encounters set station
# indices and the coordinates retained when agencies share a platform.
for feed in ["mnr", "lirr", "njt", "subway", "path", "jfk", "amtrak"]:
    read_feed(feed)

# Newark's legacy airport monorail is absent from the regional schedule datasets.
# AirTrain stop positions checked against OpenStreetMap (December 2026).
ewr = [
    ("Newark Liberty Airport", [-74.190717, 40.704415]),
    (None, [-74.189, 40.7015]),
    ("EWR Parking P4", [-74.182182, 40.696751]),
    ("EWR Terminal C", [-74.177522, 40.695998]),
    (None, [-74.1762, 40.6945]),
    ("EWR Terminal B", [-74.176632, 40.690757]),
    (None, [-74.1784, 40.6883]),
    (None, [-74.18191, 40.68718]),
    (None, [-74.1851, 40.6876]),
    ("EWR Parking P3", [-74.187375, 40.689647]),
    ("EWR Terminal A", [-74.190772, 40.687353]),
]
routes["air-ewr"] = {"id": "air-ewr", "network": "air", "name": "AirTrain Newark"}
shapes["air-ewr"] = [[xy for name, xy in ewr]]
for name, xy in ewr:
    if name:
        place(name, xy, "air-ewr")


# For these sparse shapes, reuse the actual shared trunk instead of drawing
# a straight chord across the intervening cities. The remaining spurs are approximate.
def point_for(name):
    """Look up a named trunk anchor. Only use names unique to one site here."""
    return g.Point(stations[name][0]["xy"])


def trunk(route, a, b):
    """Cut a shared alignment between the projections of two named stops."""
    lines = [g.LineString(path) for path in shapes[route]]
    p, q = point_for(a), point_for(b)
    best = min(lines, key=lambda l: l.distance(p) + l.distance(q))
    return [list(pt) for pt in substring(best, best.project(p), best.project(q)).coords]


shapes["njt-9"] = [
    trunk("njt-5", "Hoboken", "Secaucus Junction")
    + [
        [-74.0714, 40.7724],
        [-74.0817, 40.7881],
        [-74.0891, 40.7983],
        [-74.0874, 40.8067],
        [-74.0807, 40.8109],
        [-74.072114, 40.813053],
    ]
]
shapes["mnr-6"] = [
    trunk("mnr-3", "Bridgeport", "Stratford")
    + [
        stations[n][0]["xy"]
        for n in (
            "Derby-Shelton",
            "Ansonia",
            "Seymour",
            "Beacon Falls",
            "Naugatuck",
            "Waterbury",
        )
    ]
]
routes["mnr-6"]["note"] = (
    "Replacement buses are in the December 2026 feed during station work. The map shows the rail corridor."
)
for k in ["njt-9", "mnr-6", "air-ewr"]:
    routes[k]["approximate"] = True
result = []
for name, items in stations.items():
    for site in items:
        site["routes"] = sorted(u for u in site["routes"] if shapes[u])
        site["codes"] = sorted(site["codes"])
        if site["routes"]:
            result.append(site)
# NJT and Amtrak report different airport coordinates. Use the NJT rail platform.
airport = [s for s in result if s["name"] == "Newark Liberty Airport"]
for dup in airport[1:]:
    airport[0]["routes"] += dup["routes"]
    airport[0]["codes"].extend(dup["codes"])
    result.remove(dup)

# Resolve IDs only after directional platforms and airport stops are merged.
# Preserve non-consecutive returns on loop services.
names = [s["name"] for s in result]
lookup = {code: i for i, stop in enumerate(result) for code in stop["codes"]}


def sections(uid: str) -> list[list[int]]:
    """Translate feed codes into the final station indices for a route card.

    Merge consecutive platform duplicates while preserving a circuit's return
    to its origin. Require the section union to agree with station cards in
    both directions so a lost alias cannot silently hide a stop.
    """
    if uid == "air-ewr":
        return [[names.index(name) for name, _ in ewr if name]]
    trips = Counter()
    for (direction, codes), count in patterns[uid].items():
        indices = (lookup[code] for code in codes if code in lookup)
        trips[direction, tuple(i for i, _ in groupby(indices))] += count
    ordered = ordered_sections(uid, trips, names)
    expected = {i for i, station in enumerate(result) if uid in station["routes"]}
    missing = expected.symmetric_difference(i for path in ordered for i in path)
    assert not missing, (uid, [names[i] for i in missing])
    return ordered


# Acela's southern edge is track only. Its other edge, like the other
# intercity services, is a scheduled stop discovered before clipping.
routes["amtrak-40751"]["continuations"] = [{"boundary": names.index("Trenton"), "stop": names.index("Metropark")}]
routes["amtrak-40751"]["note"] = "Acela stops at New Haven and passes through Trenton without stopping."
for uid, codes in through_stops.items():
    for code in sorted(codes):
        station = lookup["amtrak-" + code]
        routes[uid].setdefault("continuations", []).append({"boundary": station, "stop": station})

data = {
    "date": date.today().isoformat(),
    "networks": [{"id": k, "name": n, "color": c} for k, n, c in networks],
    "stations": result,
    "routes": [
        dict(
            **route,
            paths=align(shapes[k], [s["xy"] for s in result if k in s["routes"]]),
            stopSequences=sections(k),
        )
        for k, route in routes.items()
        if shapes[k]
    ],
}
(OUT / "ny-rail.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
print(len(result), "stations", len(data["routes"]), "routes")
