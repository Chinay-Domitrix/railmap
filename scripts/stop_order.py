# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Derive ordered station lists from scheduled stops, independent of map geometry."""

from collections import Counter
from graphlib import TopologicalSorter
from itertools import pairwise

# A few express patterns skip alternating stops. The trips alone don't tell us
# which skipped stop comes first. Break those ties along the shared right-of-way.
MAIN_LINE = (
    "Woodside",
    "Forest Hills",
    "Kew Gardens",
    "Jamaica",
    "Hollis",
    "Queens Village",
    "Elmont-UBS Arena",
    "Bellerose",
    "Floral Park",
    "New Hyde Park",
    "Merillon Avenue",
    "Mineola",
    "Carle Place",
    "Westbury",
    "Hicksville",
)
BABYLON = ("Laurelton", "Valley Stream", "Lynbrook", "Rockville Centre")
NORTHEAST = (
    "Trenton",
    "Princeton Junction",
    "New Brunswick",
    "Metropark",
    "Newark Liberty Airport",
    "Newark Penn",
    "Penn Station",
    "New Rochelle",
    "Stamford",
    "Bridgeport",
    "New Haven",
)

# A pattern holds final station indices. Preserve repeated visits on loops.
Pattern = tuple[int, ...]
Trips = Counter[tuple[str, Pattern]]


def orient_trips(uid: str, trips: Trips, names: list[str]) -> Counter[Pattern]:
    """Combine opposite directions before inferring station precedence.

    Each feed chooses its own meaning for direction_id. Use the Northeast
    Corridor's physical order when a direction flag is ambiguous. Ignore
    single-stop fragments because they imply no ordering relationship.
    """
    direction = "1" if uid.startswith(("subway-", "njt-", "jfk-")) else "0"
    patterns: Counter[Pattern] = Counter()
    for (trip_direction, stops), count in trips.items():
        if len(stops) < 2:
            continue
        # Northeast Regional trips use both direction IDs for the same heading.
        if uid == "amtrak-88":
            reverse = NORTHEAST.index(names[stops[0]]) > NORTHEAST.index(
                names[stops[-1]]
            )
        else:
            reverse = trip_direction != direction
        patterns[stops[::-1] if reverse else stops] += count

    return patterns


def ordered_sections(uid: str, trips: Trips, names: list[str]) -> list[list[int]]:
    """Return the primary stop list, then branches with their connecting stops.

    trips counts (GTFS direction_id, ordered station indices) pairs for a
    single service. names uses the same station indices. The result covers
    the union of trips, so an individual train may skip some listed stations.

    Given trips A-B-C-D and A-B-E, a typical result is [A,B,C,D] and [B,E].
    Repeating B identifies the transfer point and does not add a unique stop.
    """
    patterns = orient_trips(uid, trips, names)
    remaining = {i for path in patterns for i in path}
    sections: list[list[int]] = []
    # Keep actual circuit order (including the return) at JFK. On Hudson-Bergen
    # Light Rail, Hoboken is an intermediate turnback on some trips. Joining
    # all edges would invent through trips from Tonnelle Avenue to 8th Street.
    if uid.startswith("jfk-") or uid == "njt-4":
        while remaining:
            path = max(
                patterns, key=lambda p: (len(remaining.intersection(p)), patterns[p])
            )
            sections.append(list(path))
            remaining.difference_update(path)
        return sections

    visits: Counter[int] = Counter()
    onward: dict[int, set[int]] = {i: set() for i in sorted(remaining)}
    for path, count in patterns.items():
        for stop in path:
            visits[stop] += count
        for a, b in pairwise(path):
            onward[a].add(b)
    if uid.startswith("lirr-"):
        lookup = {names[i]: i for i in remaining}
        for spine in (MAIN_LINE, BABYLON):
            for a, b in pairwise(lookup[n] for n in spine if n in lookup):
                onward[a].add(b)

    # TopologicalSorter visits dependencies first, so a stop's successors
    # are ready when we score it. Fail loudly if a new feed introduces a loop.
    order = list(TopologicalSorter(onward).static_order())
    while remaining:
        # A busy branch comes before an occasional extension, even if the
        # extension has more stops. Positive weights still favor a local
        # sequence over an express jump between the same two stations.
        # Compare suffixes lexicographically. First maximize visits to new
        # stops, then all visits, then the station tuple for a stable tie.
        best: dict[int, tuple[int, int, Pattern]] = {}
        for i in order:
            additional, total, tail = max(
                (best[j] for j in onward[i]), default=(0, 0, ())
            )
            score = visits[i]
            best[i] = (
                additional + (score if i in remaining else 0),
                total + score,
                (i, *tail),
            )
        path = max(best.values())[2]
        # Emit just the first uncovered interval and one known neighbor
        # on either side. A later pass can pick up a second disjoint branch.
        first = next(i for i, station in enumerate(path) if station in remaining)
        end = first + 1
        while end < len(path) and path[end] in remaining:
            end += 1
        sections.append(list(path[max(0, first - 1) : end + 1]))
        remaining.difference_update(path[first:end])
    return sections
