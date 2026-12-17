# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Attach simplified geographic polylines to the stations on their own service."""

from itertools import groupby
from math import dist

from shapely import LineString, Point


def align(
    paths: list[list[list[float]]], stations: list[list[float]]
) -> list[list[list[float]]]:
    """Reinsert platform coordinates dropped by simplification or hub merging.

    The feeds can disagree by a platform length at a terminal. Replace the
    short terminal tail so each trace ends on its marker. For intermediate
    stops, insert the platform in distance order on the nearest trace. Keep
    unrelated tracks at crossings untouched. Coordinates are WGS84 degrees.

    Each call operates on one service. Return fresh paths in input order.
    Raise ValueError when a served station lies outside the snapping radius
    of every trace. A larger radius could pull an unrelated branch toward it.
    """
    points = [Point(xy) for xy in stations]
    lines = [LineString(path) for path in paths]
    # Index by trace. The first number in each pair is cumulative distance
    # along that trace, measured from its first vertex. This is the common
    # sort key for the new platforms and the surviving survey points.
    anchors: list[list[tuple[float, list[float]]]] = [[] for _ in lines]
    clearances: list[list[tuple[float, float]]] = [[] for _ in lines]
    tolerance = 0.003
    for point, xy in zip(points, stations, strict=True):
        distance, idx = min((line.distance(point), i) for i, line in enumerate(lines))
        if distance > tolerance:
            raise ValueError(f"Missing geographic alignment for {xy} ({distance})")
        at = lines[idx].project(point)
        anchors[idx].append((at, xy))
        # Leave a short approach on each side of an offset platform. Keeping
        # vertices directly beside it would create a hairpin out to the dot.
        clearances[idx].append((at, distance * 1.5))

    result = []
    for path, line, stops, gaps in zip(paths, lines, anchors, clearances, strict=True):
        # A closed circuit can return to the same point. Projecting every
        # vertex onto the line would move the return to the start of the trip.
        start, end = 0.0, line.length
        for first, vertex in [(True, path[0]), (False, path[-1])]:
            distance, idx = min(
                (p.distance(Point(vertex)), i) for i, p in enumerate(points)
            )
            if distance > tolerance:
                continue  # A through train may continue past the zone limit.
            measure = 0.0 if first else line.length
            stops.append((measure, stations[idx]))
            if first:
                start = distance
            else:
                end = line.length - distance
        vertices = []
        measure = 0.0
        previous = path[0]
        for vertex in path:
            measure += dist(vertex, previous)
            previous = vertex
            if start <= measure <= end and all(
                abs(measure - at) >= gap for at, gap in gaps
            ):
                vertices.append((measure, vertex))
        # Adjacent duplicates are redundant. A global set would remove a
        # later visit to the same platform on an airport loop.
        ordered = (xy for _, xy in sorted(vertices + stops))
        result.append([xy for xy, _ in groupby(ordered)])
    return result
