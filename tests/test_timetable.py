# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Exercise the offline timetable compiler with small, independent GTFS feeds."""

import json
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from scripts import timetable


class TimetableTests(unittest.TestCase):
    def test_calendar_exceptions_and_overnight_boarding(self):
        """A canceled Wednesday and an added Sunday affect the next civil day too."""
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        path = root / "times.zip"
        with ZipFile(path, "w") as archive:
            archive.writestr(
                "calendar.txt",
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                "A,0,1,1,0,0,0,0,20261215,20261222\n",
            )
            archive.writestr("calendar_dates.txt", "service_id,date,exception_type\nA,20261216,2\nA,20261220,1\n")
            archive.writestr("stops.txt", "stop_id,stop_name,parent_station\nx,Platform,X\ny,Branch,\nz,Other,\n")
            archive.writestr("trips.txt", "route_id,service_id,trip_id\n3,A,local\n17,A,other\n")
            archive.writestr(
                "stop_times.txt",
                "trip_id,stop_id,arrival_time,departure_time,pickup_type,drop_off_type\n"
                "local,x,23:59:00,24:01:00,0,1\nlocal,x,24:02:00,25:00:00,1,0\n"
                "local,y,07:30:00,07:30:00,0,0\nlocal,z,06:00:00,06:00:00,0,0\n"
                "other,x,09:30:00,09:30:00,0,0\n",
            )
        calls = {"njt-2": {1: [0] * 7, 2: [0] * 7}}
        runs = {"njt-2": {1: [0] * 7, 2: [0] * 7}}
        with ZipFile(path) as archive:
            timetable.collect(archive, "njt", {"X": 1, "y": 2}, calls, runs)
        self.assertEqual(runs["njt-2"][1], [1, 128, 1, 0, 0, 0, 128])
        self.assertEqual(calls["njt-2"][1], [1, 0, 1, 0, 0, 0, 0])
        self.assertEqual(calls["njt-2"][2], [0, 128, 0, 0, 0, 0, 128])

    def test_operator_branches(self):
        self.assertEqual(timetable.line_ids("marc", {"route_id": "11704", "shape_id": "116599"}), ("marc-through",))
        self.assertEqual(timetable.line_ids("marc", {"route_id": "11704", "shape_id": "116480"}), ("marc-brunswick",))
        self.assertEqual(timetable.line_ids("light", {"route_id": "11693", "shape_id": "HV_GB"}), ("light-cromwell",))
        self.assertEqual(
            timetable.line_ids("light", {"route_id": "11693", "shape_id": "NA_HV"}), ("light-bwi", "light-cromwell")
        )

    def test_compile_both_zones(self):
        """Two MARC direction codes represent one station, while airport service has no timetable."""
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        raw = root / "data/raw"
        output = root / "public/zones"
        plan = root / "data/dc"
        for path in (raw, output, plan):
            path.mkdir(parents=True)
        (plan / "stations.csv").write_text("code,source\nWAS,marc:11958\n")
        for zone, feeds in timetable.FEEDS.items():
            lines = ["metro-blue", "marc-penn", "air-iad"] if zone == "dc" else ["path-RED"]
            rail = {
                "stations": [{"codes": ["path-11958"]}],
                "routes": [{"id": line, "network": line.split("-")[0], "stopSequences": [[0]]} for line in lines],
            }
            (output / f"{zone}-rail.json").write_text(json.dumps(rail))
            for feed in feeds:
                with ZipFile(raw / f"{feed}.zip", "w") as archive:
                    if feed not in ("marc", "path"):
                        continue
                    archive.writestr(
                        "calendar_dates.txt", "service_id,date,exception_type\nA,20261221,1\nA,20261102,1\n"
                    )
                    archive.writestr("stops.txt", "stop_id,stop_name\n11958,Central nb\n11959,Central sb\n")
                    line = "11705" if feed == "marc" else "RED"
                    archive.writestr("trips.txt", f"route_id,service_id,trip_id,shape_id\n{line},A,1,north\n")
                    archive.writestr(
                        "stop_times.txt",
                        "trip_id,stop_id,arrival_time,departure_time\n"
                        "1,11958,09:00:00,09:00:00\n1,11959,10:00:00,10:00:00\n",
                    )
        with patch.object(Path, "resolve", return_value=root / "scripts/timetable.py"):
            runpy.run_path("scripts/timetable.py", run_name="__main__")
        dc = json.loads((output / "dc-hours.json").read_text())
        self.assertNotIn("air-iad", dc["routes"])
        self.assertEqual(dc["profiles"][dc["routes"]["marc-penn"]["0"]][0], 1536)
        ny = json.loads((output / "ny-hours.json").read_text())
        self.assertEqual(ny["profiles"], [[512, 0, 0, 0, 0, 0, 0]])
