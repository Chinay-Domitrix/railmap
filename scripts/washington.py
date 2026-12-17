# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Compile Washington's corridor plan into the two zone files used by the viewer.

A corridor has a GTFS shape, a sequence of station codes and optional diagram
bends. Every service using the same track inherits that geometry, including
express trains that pass some stations without calling. Only the service's
stop sequences determine transfers, search results and the station list.
"""

import csv
import io
import json
from collections import defaultdict
from itertools import pairwise
from pathlib import Path
from typing import TypedDict
from zipfile import ZipFile

from shapely import LineString, Point
from shapely.ops import substring


class Station(TypedDict):
    """One public marker, shared by all services in a transfer complex."""

    name: str
    xy: list[float]
    routes: list[str]


def read_feed(raw: Path, feed: str, table: str):
    """Stream a single GTFS table. Nationwide Amtrak shapes can be large."""
    with (
        ZipFile(raw / f"{feed}.zip") as archive,
        archive.open(table + ".txt") as stream,
    ):
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))


def coordinates(raw: Path, feeds: set[str], wanted: set[str]):
    """Namespace stop and shape IDs by agency and retain only the selected traces."""
    stops = {}
    vertices = defaultdict(list)
    for feed in sorted(feeds):
        for row in read_feed(raw, feed, "stops"):
            key = feed + ":" + row["stop_id"]
            stops[key] = [float(row["stop_lon"]), float(row["stop_lat"])]
        for row in read_feed(raw, feed, "shapes"):
            key = feed + ":" + row["shape_id"]
            if key in wanted:
                vertices[key].append(
                    (
                        int(row["shape_pt_sequence"]),
                        (float(row["shape_pt_lon"]), float(row["shape_pt_lat"])),
                    )
                )
    # Metro repeats survey points in short reversals beside platforms.
    # These corridors have no loops, so retain only the first visit.
    shapes = {
        key: LineString(list(dict.fromkeys(xy for _, xy in sorted(points))))
        for key, points in vertices.items()
    }
    return stops, shapes


def trace(
    line: LineString, anchors: list[list[float]], clearance: float = 0.00095
) -> list[list[float]]:
    """Clip a survey between successive platforms, even on a reversed trip.

    The station table supplies one location for a transfer complex. Trim a
    short approach on either side of each platform to avoid a spur out to a
    neighboring operator's stop. Offsets and tolerances are in WGS84 degrees.
    """
    measures = []
    for xy in anchors:
        point = Point(xy)
        offset = line.distance(point)
        if offset > 0.005:
            raise ValueError(f"Station {xy} is too far from its track ({offset})")
        measures.append((line.project(point), max(clearance, offset * 1.5)))
    result = [anchors[0]]
    for i, ((a, left), (b, right)) in enumerate(pairwise(measures)):
        if abs(a - b) > left + right:
            sign = 1 if a < b else -1
            part = substring(line, a + sign * left, b - sign * right)
            result.extend(
                [round(x, 6), round(y, 6)] for x, y in part.simplify(0.00012).coords
            )
        result.append(anchors[i + 1])
    return result


def sequence(run: str, calls: dict[str, list[str]]) -> list[str]:
    """Read a run in travel order. A minus sign traverses a corridor backwards."""
    result: list[str] = []
    for token in run.split():
        segment = calls[token.removeprefix("-")]
        if token.startswith("-"):
            segment = segment[::-1]
        if result and result[-1] != segment[0]:
            raise ValueError(f"Disconnected corridors in {run}")
        result.extend(segment[1:] if result else segment)
    return result


def assign_services(routes, ids, stations: list[Station], calls, paths, segments):
    """Expand corridor runs into passenger stops and painted track separately.

    The explicit call list of an express service omits nonstops. Keep their
    track and the continuation arrows, but never add them to the sidebar.
    """
    for route in routes:
        runs = route.pop("runs")
        route["network"] = route["id"].split("-")[0]
        patterns = [sequence(run, calls) for run in runs]
        if "calls" in route:
            patterns = [part.split() for part in route.pop("calls")]
        route["stopSequences"] = [[ids[c] for c in part] for part in patterns]
        for i in sorted({ids[c] for part in patterns for c in part}):
            stations[i]["routes"].append(route["id"])
        if "exits" in route:
            route["continuations"] = [
                {"boundary": ids[edge], "stop": ids[stop]}
                for edge, stop in route.pop("exits")
            ]
        keys = [key.removeprefix("-") for run in runs for key in run.split()]
        route["paths"] = [paths[key] for key in keys]
        for key in keys:
            segments[key]["routes"].append(route["id"])


def compile_zone(root: Path) -> None:
    """Use CSV row order for stable URL indices and project the same IDs into both views."""
    plan = root / "data/dc"
    output = root / "public/zones"
    rail = json.loads((plan / "services.json").read_text())
    corridors = json.loads((plan / "corridors.json").read_text())
    with (plan / "stations.csv").open() as stream:
        rows = list(csv.DictReader(stream))
    ids = {row["code"]: i for i, row in enumerate(rows)}
    wanted = {shape for shape, _ in corridors.values() if isinstance(shape, str)}
    stops, shapes = coordinates(
        root / "data/raw", {key.split(":")[0] for key in wanted}, wanted
    )
    diagram = {}
    stations: list[Station] = []
    for i, row in enumerate(rows):
        # Dulles has no GTFS feed. Its airside platforms have literal coordinates.
        source = row["source"]
        xy = (
            stops[source]
            if not source.startswith("@")
            else list(map(float, source[1:].split(":")))
        )
        stations.append({"name": row["name"], "xy": xy, "routes": []})
        diagram[i] = {
            "xy": [int(row["x"]), int(row["y"])],
            "side": row["side"],
            "angle": 0,
        }

    calls, paths, segments = {}, {}, {}
    for key, (shape, diagram_path) in corridors.items():
        tokens = diagram_path.split()
        calls[key] = [token for token in tokens if token in ids]
        anchors = [stations[ids[code]]["xy"] for code in calls[key]]
        # Metro traces contain short switchbacks near platform entrances.
        # Other operators need tighter approach curves, especially light rail.
        if isinstance(shape, str):
            clearance = 0.0027 if shape.startswith("wmata:") else 0.00095
            paths[key] = trace(shapes[shape], anchors, clearance)
        else:
            paths[key] = trace(LineString(shape), anchors)
        segments[key] = {
            "routes": [],
            "path": [
                diagram[ids[t]]["xy"] if t in ids else list(map(int, t.split(",")))
                for t in tokens
            ],
        }

    assign_services(rail["routes"], ids, stations, calls, paths, segments)
    rail["stations"] = stations
    art = {"stations": diagram, "segments": list(segments.values())}
    for name, data in [("rail", rail), ("diagram", art)]:
        (output / f"dc-{name}.json").write_text(json.dumps(data, separators=(",", ":")))


if __name__ == "__main__":
    compile_zone(Path(__file__).resolve().parents[1])
