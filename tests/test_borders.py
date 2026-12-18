# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Check the Census extraction offline and compare jurisdictions across projections."""

import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import shapefile
import shapely as g

from scripts import fetch


def station_groups(frame, traces, stations):
    """Use the sheet edge to close the outer states. Empty districts and offshore islands have no stops."""
    network = g.union_all([frame.boundary, *map(g.LineString, traces)])
    districts = g.get_parts(g.polygonize(g.get_parts(network)))
    points = g.points(stations)
    return {frozenset(g.contains(region, points).nonzero()[0]) for region in districts} - {frozenset()}


class BorderTests(unittest.TestCase):
    def test_adjacent_counties_form_one_state_line(self):
        """A county seam ends at the state line. An isolated county adds no boundary."""
        with tempfile.TemporaryDirectory() as temp:
            raw = Path(temp) / "data/raw"
            zones = Path(temp) / "public/zones"
            raw.mkdir(parents=True)
            zones.mkdir(parents=True)
            with shapefile.Writer(str(raw / "counties")) as writer:
                writer.field("GEOID", "C")
                for code, area in [
                    ("01001", g.box(0, 0, 1, 1)),
                    ("01003", g.box(0, 1, 1, 2)),
                    ("02001", g.box(1, 0, 2, 2)),
                    ("03001", g.box(3, 0, 4, 1)),
                ]:
                    writer.poly([list(area.exterior.coords)[::-1]])
                    writer.record(code)
            with ZipFile(raw / "counties.zip", "w") as archive:
                for ext in ("shp", "dbf", "shx"):
                    archive.write(raw / f"counties.{ext}", f"counties.{ext}")

            region = {"boundary": list(g.box(-1, -1, 5, 3).exterior.coords), "borders": "lines.json"}
            (zones / "index.json").write_text(json.dumps([region, {}]))
            with patch.object(fetch, "RAW", raw), patch.dict(sys.modules, fetch=fetch):
                # Importing the compiler for a one-zone build must leave registered files alone.
                module = runpy.run_path("scripts/borders.py")
                interior = list(g.box(0.2, 0.5, 0.8, 1.5).exterior.coords)
                self.assertEqual(module["state_borders"](raw / "counties.zip", interior), [])
                self.assertFalse((zones / "lines.json").exists())
                runpy.run_path("scripts/borders.py", run_name="__main__")
            [line] = json.loads((zones / "lines.json").read_text())
            self.assertEqual(sorted(line), [[1, 0], [1, 2]])

    def test_every_station_keeps_its_jurisdiction(self):
        """Compare sets of station IDs, so exchanging two stops cannot pass a count-only check."""
        zones = Path("public/zones")
        for zone in json.loads((zones / "index.json").read_text()):
            with self.subTest(zone=zone["id"]):
                rail = json.loads((zones / zone["rail"]).read_text())
                diagram = json.loads((zones / zone["diagram"]).read_text())
                paper = json.loads((zones / zone["paper"]).read_text())
                traces = json.loads((zones / zone["borders"]).read_text()) if "borders" in zone else []
                boundary = g.Polygon(zone["boundary"])
                frame = g.box(*paper["extent"])
                if zone["id"] == "ny":
                    # NJ and NY stop sharing a boundary offshore. Close that gap only for polygonization.
                    for lines, edge, offshore in [
                        (traces, boundary, (-73.89, 40.49)),
                        (paper["borders"], frame, (806, 994)),
                    ]:
                        ends = [point for line in lines for point in (line[0], line[-1])]
                        end = min(map(g.Point, ends), key=g.Point(offshore).distance)
                        lines.append(list(g.shortest_line(end, edge.boundary).coords))
                geographic = [station["xy"] for station in rail["stations"]]
                schematic = [diagram["stations"][str(i)]["xy"] for i in range(len(geographic))]
                expected = station_groups(boundary, traces, geographic)
                occupied_states = {"ny": 3, "dc": 4, "bos": 2, "chi": 4, "phl": 3}
                self.assertEqual(len(expected), occupied_states.get(zone["id"], 1))
                self.assertEqual(set().union(*expected), set(range(len(geographic))))
                self.assertEqual(station_groups(frame, paper["borders"], schematic), expected)
