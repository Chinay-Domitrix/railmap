# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Extract shared state and District boundaries from the cached TIGER/Line counties."""

import json
from collections import defaultdict
from itertools import combinations
from pathlib import Path

import shapefile
import shapely as g
from fetch import RAW
from shapely.geometry import shape


def state_borders(archive: Path, boundary: list[list[float]]) -> list[list[list[float]]]:
    """Return open traces in longitude and latitude, with a small bleed for the rounded zone clip.

    County GEOIDs start with a two-digit state code. Dissolve counties before intersecting pairs of
    outlines so that internal borders disappear, each shared edge occurs once, and river and harbor
    boundaries survive. Subtracting water first would turn them into separate shorelines.
    """
    extent = g.Polygon(boundary).buffer(0.03)
    counties = defaultdict(list)
    with shapefile.Reader(str(archive)) as reader:
        for feature in reader.iterShapeRecords(bbox=extent.bounds):
            assert feature.record is not None
            assert feature.shape is not None
            code = str(feature.record.GEOID)[:2]
            counties[code].append(shape(feature.shape.__geo_interface__))

    outlines = [g.coverage_union_all(counties[code]).boundary for code in sorted(counties)]
    traces = []
    for first, second in combinations(outlines, 2):
        shared = first.intersection(second).intersection(extent)
        # Join individual survey edges before simplifying. Point contacts contribute no line.
        for line in g.get_parts(g.line_merge(shared)):
            traces.append([[round(x, 5), round(y, 5)] for x, y in line.simplify(0.00004).coords])
    return traces


def compile_borders(zones: Path) -> None:
    """Build all registered border layers from one local archive, without refreshing any feeds."""
    for zone in json.loads((zones / "index.json").read_text()):
        if "borders" in zone:
            paths = state_borders(RAW / "counties.zip", zone["boundary"])
            (zones / zone["borders"]).write_text(json.dumps(paths, separators=(",", ":")))


if __name__ == "__main__":
    compile_borders(RAW.parents[1] / "public/zones")
