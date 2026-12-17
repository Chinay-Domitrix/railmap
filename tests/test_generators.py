# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Exercise the map generators without downloading feeds or rewriting a snapshot."""

import json
import runpy
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from scripts import fetch
from scripts.alignment import align
from scripts.stop_order import Trips, ordered_sections


class ScheduleTests(unittest.TestCase):
    def test_branches_share_one_junction_and_ignore_singletons(self):
        trips: Trips = Counter(
            {("1", (0, 1, 2, 3)): 8, ("0", (4, 1, 0)): 3, ("1", (5,)): 9}
        )
        self.assertEqual(
            ordered_sections("subway-A", trips, []), [[0, 1, 2, 3], [1, 4]]
        )

    def test_loop_keeps_return_visit(self):
        trips: Trips = Counter({("1", (0, 1, 2, 0)): 1})
        self.assertEqual(ordered_sections("jfk-1", trips, []), [[0, 1, 2, 0]])

    def test_direction_flags_and_express_ties(self):
        east: Trips = Counter({("0", (0, 1, 3)): 1, ("0", (0, 2, 3)): 12})
        names = ["Woodside", "Forest Hills", "Kew Gardens", "Jamaica"]
        self.assertEqual(ordered_sections("lirr-1", east, names), [[0, 1, 2, 3]])
        both: Trips = Counter({("0", (0, 1)): 1, ("0", (1, 0)): 1})
        self.assertEqual(
            ordered_sections("amtrak-88", both, ["Trenton", "New Haven"]), [[0, 1]]
        )


class MapTests(unittest.TestCase):
    def test_platforms_replace_nearby_vertices_without_cutting_another_track(self):
        tracks = [[[0.0, 0.0], [0.1, 0.0], [0.2, 0.0]], [[0.0, 0.1], [0.2, 0.1]]]
        stops = [[0.001, 0.0], [0.1, 0.001], [0.199, 0.0]]
        self.assertEqual(align(tracks, stops), [stops, tracks[1]])
        with self.assertRaisesRegex(ValueError, "Missing geographic alignment"):
            align(tracks, [[0.1, 0.05]])

    def test_compile_all_schematic_stations_and_service_ends(self):
        expected = Path("public/zones/ny-diagram.json").read_text()
        with patch.object(Path, "write_text", autospec=True) as write:
            diagram = runpy.run_path("scripts/diagram.py")
        write.assert_called_once()
        self.assertEqual(json.loads(write.call_args.args[1]), json.loads(expected))

        # A uniquely named interchange can serve as an alignment anchor for
        # a through service. A second placement must agree with the first.
        run = diagram["run"]
        stop = diagram["by_name"]["Trenton"][0]
        x, y = diagram["stations"][stop]["xy"]
        run("subway-G", [x, y, x + 1, y], "Trenton|")
        with self.assertRaises(AssertionError):
            run("subway-G", [x + 1, y, x + 2, y], "Trenton|")


class DownloadTests(unittest.TestCase):
    def test_fetch_command_reuses_complete_archive_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "data/raw"
            raw.mkdir(parents=True)
            for name in fetch.SOURCES:
                with ZipFile(raw / f"{name}.zip", "w"):
                    pass
            with (
                patch.object(Path, "resolve", return_value=root / "scripts/fetch.py"),
                patch.object(fetch.subprocess, "run") as download,
            ):
                runpy.run_path("scripts/fetch.py", run_name="__main__")
            download.assert_not_called()

    def test_cached_zip_survives_an_invalid_refresh(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(fetch, "RAW", Path(tmp)),
        ):
            source = ("feed", "https://example.org/feed.zip")
            archive = Path(tmp, "feed.zip")
            temp = archive.with_suffix(".download")
            with ZipFile(temp, "w") as feed:
                feed.writestr("stops.txt", "stop_id,stop_name")
            with patch.object(fetch.subprocess, "run") as download:
                fetch.fetch(source)
                previous = archive.read_bytes()
                fetch.fetch(source)
                download.assert_called_once()
                temp.write_text("maintenance")
                with (
                    patch.object(sys, "argv", ["fetch.py", "--refresh"]),
                    self.assertRaises(ValueError),
                ):
                    fetch.fetch(source)
                self.assertEqual(archive.read_bytes(), previous)
