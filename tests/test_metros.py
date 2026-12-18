# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Check the joins between each regional snapshot, the two maps and the local timetable."""

import json
import unittest
from pathlib import Path

ZONES = Path("public/zones")

# A metro includes services outside its rapid transit network. Keep these names independent
# of the catalog, so dropping a feed cannot silently shrink the expected set.
NETWORKS = {
    "atl": "marta streetcar amtrak air",
    "bos": "mbta commuter cape amtrak",
    "chi": "cta metra shore amtrak air",
    "cle": "rta amtrak",
    "hon": "hart",
    "la": "la metrolink arrow angels amtrak",
    "mia": "dade mover tri bright amtrak air",
    "phl": "septa regional patco njt amtrak",
    "sf": "bart muni historic cable caltrain vta smart ace amtrak air",
    "sju": "pr",
    "cu": "fcc regional suburban hershey",
    "do": "opret",
}


def load(file):
    return json.loads((ZONES / file).read_text())


def endpoints(paths):
    """Each regional path starts and ends at a station or junction, including shared trunks."""
    return {tuple(pt) for path in paths for pt in (path[0], path[-1])}


class MetroTests(unittest.TestCase):
    def test_every_zone_has_a_ridership_estimate(self):
        for zone in load("index.json"):
            with self.subTest(zone=zone["id"]):
                self.assertIs(type(zone["averageDailyRidership"]), int)
                self.assertGreater(zone["averageDailyRidership"], 0)

    def test_networks_stops_and_alignments(self):
        catalog = load("index.json")
        by_id = {zone["id"]: zone for zone in catalog}
        self.assertEqual(len(catalog), len(by_id))
        for region, expected in NETWORKS.items():
            with self.subTest(region=region):
                zone = by_id[region]
                rail = load(zone["rail"])
                drawing = load(zone["diagram"])
                groups = {network["id"] for network in rail["networks"]}
                self.assertEqual(groups, set(expected.split()))
                self.assertEqual(groups, {line["network"] for line in rail["routes"]})
                services = {line["id"] for line in rail["routes"]}
                self.assertEqual(len(services), len(rail["routes"]))
                stops = rail["stations"]
                self.assertEqual(len(stops), len(drawing["stations"]))
                for stop in stops:
                    self.assertTrue(stop["name"].strip())
                    self.assertTrue(stop["routes"] and set(stop["routes"]) <= services)
                for line in rail["routes"]:
                    key = line["id"]
                    calls = {i for i, station in enumerate(stops) if key in station["routes"]}
                    self.assertGreaterEqual(len(calls), 2, key)
                    self.assertEqual(calls, {i for part in line["stopSequences"] for i in part}, key)
                    geography = endpoints(line["paths"])
                    schematic = endpoints(part["path"] for part in drawing["segments"] if key in part["routes"])
                    for i in calls:
                        self.assertIn(tuple(stops[i]["xy"]), geography, key)
                        self.assertIn(tuple(drawing["stations"][str(i)]["xy"]), schematic, key)

    def test_local_service(self):
        for zone in load("index.json"):
            with self.subTest(zone=zone["id"]):
                # Cuba publishes dated departures. A recurring weekly filter would imply runs on the wrong dates.
                if zone["id"] == "cu":
                    self.assertNotIn("timetable", zone)
                    continue
                hours = load(zone["timetable"])
                self.assertEqual(set(hours["routes"]), set(hours["runs"]))
                for profile in hours["profiles"]:
                    self.assertEqual(len(profile), 7)
                    self.assertTrue(all(0 <= day < 1 << 24 for day in profile))
                for line in load(zone["rail"])["routes"]:
                    key = line["id"]
                    if key not in hours["routes"]:
                        self.assertIn(line["network"], {"air", "angels"})
                        continue
                    calls = {str(i) for section in line["stopSequences"] for i in section}
                    for field in ("routes", "runs"):
                        self.assertEqual(set(hours[field][key]), calls, key)
                        self.assertTrue(all(0 <= n < len(hours["profiles"]) for n in hours[field][key].values()))

    def test_santo_domingo_transfer_and_closing_hour(self):
        rail = load("do-rail.json")
        transfers = [s["name"] for s in rail["stations"] if len(s["routes"]) > 1]
        self.assertEqual(transfers, ["Juan Pablo Duarte"])
        self.assertEqual(len(rail["stations"]), 38)
        timetable = load("do-hours.json")
        for calls in timetable["routes"].values():
            for profile in set(calls.values()):
                for day, hours in enumerate(timetable["profiles"][profile]):
                    # At 10 PM the Metro still has a half hour of weekday service.
                    active = [hour for hour in range(24) if hours & (1 << hour)]
                    self.assertEqual(active, list(range(6, 23 if day < 5 else 22)))

    def test_split_services_keep_their_own_stops(self):
        for region, key, count, terminal in [
            ("hon", "hart-181", 13, "Kahauiki · Kalihi Transit Center"),
            ("sju", "pr-tu", 16, "Sagrado Corazón"),
            ("do", "opret-1", 16, "Mamá Tingó"),
            ("do", "opret-2", 23, "Pablo Adón Guzmán · Los Alcarrizos"),
            ("cu", "fcc-1", 10, "La Habana · La Coubre"),
            ("mia", "dade-green", 22, "Palmetto"),
            ("mia", "dade-orange", 16, "Miami International Airport"),
            ("la", "arrow-redlands", 5, "Redlands - University"),
            ("phl", "patco-2", 14, "Lindenwold"),
            ("phl", "septa-m1", 22, "69th St Transit Center"),
        ]:
            with self.subTest(line=key):
                rail = load(region + "-rail.json")
                route = next(line for line in rail["routes"] if line["id"] == key)
                [section] = route["stopSequences"]
                names = [rail["stations"][i]["name"] for i in section]
                self.assertEqual(len(names), count)
                self.assertIn(terminal, (names[0], names[-1]))
