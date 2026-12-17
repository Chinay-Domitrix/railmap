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
from shapely import Polygon, box

from scripts import alignment, fetch, stop_order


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
        self.enterContext(
            patch.dict(
                sys.modules, fetch=fetch, alignment=alignment, stop_order=stop_order
            )
        )

    def test_county_water_cuts_holes_and_preserves_small_channels(self):
        county = [(box(-74, 40, -73, 41), 0, "")]
        write_shapes(self.raw, "county", county)
        write_shapes(self.raw, "counties", county)
        write_shapes(
            self.raw,
            "36061",
            [
                (box(-73.9, 40.1, -73.8, 40.2), 95000, "H1010"),
                (box(-73.6, 40.4, -73.5, 40.5), 30000, "H3010"),
                (box(-73.3, 40.7, -73.2, 40.8), 10000, "H3010"),
            ],
        )
        with patch.object(fetch, "WATER", ["36061"]):
            module = runpy.run_path("scripts/coast.py")
        [rings] = json.loads((self.out / "ny-coast.json").read_text())
        self.assertEqual(len(rings), 3)
        self.assertAlmostEqual(Polygon(rings[0], rings[1:]).area, 0.98)
        self.assertEqual(module["render"](0.001, 1.0), [])
        # Census tables can contain DBF records without corresponding geometry.
        with patch.object(shapefile, "Reader") as reader:
            from types import SimpleNamespace

            reader.return_value.__enter__.return_value.iterShapeRecords.return_value = [
                SimpleNamespace(shape=None)
            ]
            self.assertEqual(list(module["rows"]("empty")), [])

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
                "OUT": ("Outside", -75.23, 40.05),
                "NRO": ("New Rochelle", -73.77, 40.91),
                "EWR": ("Airport", -74.190717, 40.709),
                "platform": ("Airport rail platform", -74.190717, 40.704415),
            },
            [
                ("40751", 2, "OUT MET NYP", "OUT TRE MET NYP"),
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
        self.assertEqual(names[acela["continuation"]["boundary"]], "Trenton")
        self.assertEqual(
            [names[i] for i in acela["stopSequences"][0]], ["Penn Station", "Metropark"]
        )
        self.assertEqual(acela["paths"][0][0], [-74.75, 40.22])
        self.assertEqual(routes["njt-4"]["network"], "light")
        self.assertEqual(routes["subway-SI"]["network"], "sir")
        self.assertEqual(routes["subway-G"]["color"], "#123456")
        self.assertEqual(names.count("7 Av"), 2)
        self.assertIn("JFK Terminal 1", names)
        self.assertNotIn("Terminal 2", names)
        self.assertEqual(names.count("Newark Liberty Airport"), 1)
        self.assertEqual(len(routes["njt-5"]["paths"]), 1)
        self.assertNotIn("njt-8", routes)
        self.assertNotIn("amtrak-far", routes)
        self.assertNotIn("amtrak-missing", routes)
        self.assertNotIn("New Rochelle", names)
