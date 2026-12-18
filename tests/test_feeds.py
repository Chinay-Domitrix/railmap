# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Compile a miniature zone from local archives in a temporary directory."""

import csv
import io
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import shapefile
from shapely import LineString, Polygon, box

from scripts import alignment, fetch, stop_order, washington


def write_feed(raw, name, stations, runs):
    """Use stop IDs as shape vertices. Reverse the CSV rows to test sequence sorting."""
    tables: dict[str, list[list[object]]] = {
        "routes": [["route_id", "route_long_name", "route_type", "route_color"]],
        "stops": [["stop_id", "stop_name", "stop_lon", "stop_lat"]],
        "trips": [["route_id", "trip_id", "shape_id", "direction_id"]],
        "stop_times": [["trip_id", "stop_id", "stop_sequence"]],
        "shapes": [["shape_id", "shape_pt_lon", "shape_pt_lat", "shape_pt_sequence"]],
    }
    for code, record in stations.items():
        tables["stops"].append([code, *record])
    for index, (number, mode, calls, path) in enumerate(runs):
        tables["routes"].append([number, name, mode, "123456"])
        tables["trips"].append([number, index, index if path else "", "1"])
        for order, station in reversed(list(enumerate(calls.split()))):
            tables["stop_times"].append([index, station, order])
        for order, station in reversed(list(enumerate(path.split()))):
            tables["shapes"].append([index, *stations[station][1:], order])
    with ZipFile(raw / (name + ".zip"), "w") as archive:
        for table, rows in tables.items():
            content = io.StringIO()
            csv.writer(content).writerows(rows)
            archive.writestr(table + ".txt", content.getvalue())


def write_shapes(raw, name, features):
    """Package a real shapefile with the three Census fields used by coast.py."""
    with shapefile.Writer(str(raw / name)) as writer:
        writer.field("GEOID", "C")
        writer.field("AWATER", "N")
        writer.field("MTFCC", "C")
        for geometry, area, kind in features:
            writer.poly([list(geometry.exterior.coords)[::-1]])
            writer.record("36061", area, kind)
    with ZipFile(raw / (name + ".zip"), "w") as archive:
        for ext in ("shp", "dbf", "shx"):
            file = raw / f"{name}.{ext}"
            archive.write(file, file.name)


class FeedTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.raw = root / "data/raw"
        self.out = root / "public/zones"
        self.raw.mkdir(parents=True)
        self.out.mkdir(parents=True)
        self.enterContext(patch.object(fetch, "RAW", self.raw))
        # Mirror imports when the command-line entry points run from scripts/.
        self.enterContext(patch.dict(sys.modules, fetch=fetch, alignment=alignment, stop_order=stop_order))

    def test_county_water_cuts_holes_and_preserves_small_channels(self):
        county = [(box(-76, 40, -75, 41), 0, "")]
        write_shapes(self.raw, "county", county)
        write_shapes(self.raw, "counties", county)
        write_shapes(
            self.raw,
            "36061",
            [
                (box(-75.9, 40.1, -75.8, 40.2), 95000, "H1010"),
                (box(-75.6, 40.4, -75.5, 40.5), 30000, "H3010"),
                (box(-75.3, 40.7, -75.2, 40.8), 10000, "H3010"),
            ],
        )
        with patch.object(fetch, "WATER", ["36061"]):
            module = runpy.run_path("scripts/coast.py")
        with (
            patch.object(fetch, "DC_WATER", ["36061"]),
            patch.object(sys, "argv", ["coast.py", "--dc"]),
        ):
            runpy.run_path("scripts/coast.py")
        self.assertEqual(
            (self.out / "dc-coast.json").read_bytes(),
            (self.out / "ny-coast.json").read_bytes(),
        )
        [rings] = json.loads((self.out / "ny-coast.json").read_text())
        self.assertEqual(len(rings), 3)
        self.assertAlmostEqual(Polygon(rings[0], rings[1:]).area, 0.98)
        self.assertEqual(module["render"](0.001, 1.0), [])
        # Census tables can contain DBF records without corresponding geometry.
        with patch.object(shapefile, "Reader") as reader:
            from types import SimpleNamespace

            reader.return_value.__enter__.return_value.iterShapeRecords.return_value = [SimpleNamespace(shape=None)]
            self.assertEqual(list(module["rows"]("empty")), [])

    def test_shared_track_and_express_calls(self):
        """Reverse the survey, skip a stop and keep the through train's arrow."""
        root = self.raw.parents[1]
        plan = root / "data/dc"
        plan.mkdir()
        (plan / "stations.csv").write_text(
            "code,source,x,y,side,name\n"
            "A,wmata:a,0,0,n,West\nB,wmata:b,10,0,s,Middle\n"
            "C,wmata:c,20,0,n,East\nD,@-76.979:39,30,10,s,Terminal\n"
        )
        write_feed(
            self.raw,
            "wmata",
            {
                "a": ("West", -77, 39),
                "b": ("Middle", -76.999, 39),
                "c": ("East", -76.98, 39),
            },
            [(0, 2, "a b c", "c b a b a"), (1, 2, "a c", "a c")],
        )
        (plan / "corridors.json").write_text(
            '{"west":["wmata:0","A B C"],"east":[[[-76.98,39],[-76.979,39]],"C 25,5 D"]}'
        )
        (plan / "services.json").write_text(
            '{"routes":[{"id":"test-local","runs":["west east"]},'
            '{"id":"test-fast","runs":["-west"],"calls":["C B"],"exits":[["A","B"]]}]}'
        )
        with patch.object(Path, "resolve", return_value=root / "scripts/washington.py"):
            runpy.run_path("scripts/washington.py", run_name="__main__")
        rail = json.loads((self.out / "dc-rail.json").read_text())
        local, fast = rail["routes"]
        self.assertEqual(local["stopSequences"], [[0, 1, 2, 3]])
        self.assertEqual(fast["stopSequences"], [[2, 1]])
        self.assertEqual(fast["continuations"], [{"boundary": 0, "stop": 1}])
        self.assertEqual(rail["stations"][0]["routes"], ["test-local"])
        self.assertEqual(local["paths"][0], fast["paths"][0])
        self.assertEqual(local["paths"][0][0], [-77, 39])
        self.assertEqual(local["paths"][1][-1], [-76.979, 39])
        art = json.loads((self.out / "dc-diagram.json").read_text())
        self.assertEqual(art["segments"][1]["path"][1], [25, 5])
        with self.assertRaisesRegex(ValueError, "Disconnected"):
            washington.sequence("a -a a a", {"a": ["A", "B"]})
        with self.assertRaisesRegex(ValueError, "too far"):
            washington.trace(LineString([(0, 0), (0, 1)]), [[1, 0]])

    def test_compile_seven_feeds_with_shared_hubs_and_an_express_boundary(self):
        branch = [
            "Bridgeport",
            "Stratford",
            "Derby-Shelton",
            "Ansonia",
            "Seymour",
            "Beacon Falls",
            "Naugatuck",
            "Waterbury",
        ]
        write_feed(
            self.raw,
            "mnr",
            {str(i): (name, -73.2 + i * 0.02, 41.2) for i, name in enumerate(branch)},
            [("3", 2, "0 1", "0 1"), ("6", 2, "0 1 2 3 4 5 6 7", "0 7")],
        )
        write_feed(
            self.raw,
            "njt",
            {
                "H": ("Hoboken Terminal", -74.03, 40.74),
                "S": ("Secaucus Lower Level", -74.075, 40.76),
                "M": ("Meadowlands Rail Station", -74.072114, 40.813053),
                "T": ("Trenton Transit Center", -74.75, 40.22),
                "P": ("Metropark", -74.32, 40.57),
                "E": ("Newark Airport Railroad Station", -74.190717, 40.704415),
                "N": ("9TH STREET HBLR STATION", -74.04, 40.75),
            },
            [
                ("5", 2, "H S", "H S"),
                ("9", 2, "H S M", "H M"),
                ("1", 2, "T H", "T H"),
                ("2", 2, "T P E", "T P E"),
                ("4", 0, "H N", "H N"),
                ("8", 2, "H S", ""),
                ("5", 2, "H S", "H S"),
                ("5", 2, "H S", "H H"),
            ],
        )
        write_feed(
            self.raw,
            "amtrak",
            {
                "NYP": ("New York", -73.99, 40.75),
                "MET": ("Metropark", -74.32, 40.57),
                "TRE": ("Trenton", -74.75, 40.22),
                "POU": ("Poughkeepsie", -73.94, 41.70),
                "NHV": ("New Haven", -72.93, 41.3),
                "BOS": ("Boston", -71.06, 42.35),
                "OUT": ("Outside", -75.23, 40.05),
                "NRO": ("New Rochelle", -73.77, 40.91),
                "EWR": ("Airport", -74.190717, 40.709),
                "platform": ("Airport rail platform", -74.190717, 40.704415),
            },
            [
                ("40751", 2, "OUT MET NYP NHV BOS", "OUT TRE MET NYP NHV BOS"),
                ("40751", 2, "NYP NHV BOS", "NYP NHV BOS"),
                ("88", 2, "TRE EWR NYP", "TRE MET platform NYP"),
                ("99", 2, "POU NHV", "POU NHV"),
                ("bus", 3, "TRE MET", "TRE MET"),
                ("missing", 2, "NRO NYP", "NRO"),
                ("far", 2, "NYP MET", "OUT POU"),
            ],
        )
        write_feed(
            self.raw,
            "subway",
            {
                "a": ("7 Av", -74, 40.7),
                "b": ("7 Av", -74.001, 40.7),
                "c": ("Park", -74.1, 40.6),
            },
            [("G", 1, "a b", "a b"), ("SI", 2, "b c", "b c")],
        )
        for feed, code, stop in [
            ("jfk", "1", "Terminal 1"),
            ("path", "RED", "Newark"),
            ("lirr", "1", "Jamaica"),
        ]:
            write_feed(
                self.raw,
                feed,
                {
                    "a": (stop, -73.8, 40.7),
                    "b": ("Terminal 2", -73.81, 40.7),
                    "c": ("End", -73.82, 40.7),
                },
                [(code, 2, "a b c", "a b c")],
            )

        runpy.run_path("scripts/rail.py")
        data = json.loads((self.out / "ny-rail.json").read_text())
        routes = {route["id"]: route for route in data["routes"]}
        names = [station["name"] for station in data["stations"]]
        acela = routes["amtrak-40751"]
        self.assertCountEqual(
            [(names[edge["boundary"]], names[edge["stop"]]) for edge in acela["continuations"]],
            [("Trenton", "Metropark"), ("New Haven", "New Haven")],
        )
        self.assertEqual([names[i] for i in acela["stopSequences"][0]], ["New Haven", "Penn Station", "Metropark"])
        # The other train in this fixture really starts at Trenton.
        self.assertNotIn("continuations", routes["amtrak-88"])
        self.assertNotIn("Boston", names)
        self.assertEqual(acela["paths"][0][0], [-74.75, 40.22])
        self.assertEqual(routes["njt-4"]["network"], "light")
        self.assertEqual(routes["subway-SI"]["network"], "sir")
        self.assertEqual(routes["subway-G"]["color"], "#123456")
        self.assertEqual(routes["path-RED"]["color"], "#123456")
        self.assertEqual(names.count("7 Av"), 2)
        self.assertIn("JFK Terminal 1", names)
        self.assertNotIn("Terminal 2", names)
        self.assertEqual(names.count("Newark Liberty Airport"), 1)
        self.assertEqual(len(routes["njt-5"]["paths"]), 1)
        self.assertNotIn("njt-8", routes)
        self.assertNotIn("amtrak-far", routes)
        self.assertNotIn("amtrak-missing", routes)
        self.assertNotIn("New Rochelle", names)
