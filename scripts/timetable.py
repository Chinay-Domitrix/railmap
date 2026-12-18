# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Compile the public timetable into a week of local, hourly station calls.

Each profile has seven 24-bit integers, starting on Monday. A bit is set
when a passenger may board or alight in that clock hour. Reuse profiles
across stations and across projections. No trip records reach the browser.
"""

import csv
import io
import json
from collections import defaultdict
from copy import deepcopy
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZipFile

WEEK = date(2026, 12, 16)
PATH_WEEK = date(2026, 11, 2)
DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
FEEDS = {"ny": ("mnr", "lirr", "njt", "subway", "path", "amtrak"), "dc": ("marc", "vre", "balt", "light", "amtrak")}
DC_LINES = {
    "marc": {"11704": "marc-brunswick", "11705": "marc-penn", "11706": "marc-camden"},
    "vre": {"2": "vre-fredericksburg", "4": "vre-manassas"},
    "balt": {"11682": "baltimore-metro"},
}
# Interchanges in the DC plan use just one agency's platform ID.
# Other operators must map onto the same station, never a nearby namesake.
TRANSFERS = {
    "marc": {"11954": "A14", "11958": "WAS", "11957": "B08", "11988": "NCR", "12015": "E09", "12014": "E10"},
    "light": {"s7034": "BAL", "s7013": "CAM"},
    "vre": {str(i).zfill(32): code for i, code in [(1, "WAS"), (2, "LE"), (4, "ALX"), (5, "J03")]},
    "amtrak": {"RKV": "A14", "LOR": "AUT"},
}
Calls = dict[str, dict[int, list[int]]]


def table(archive: ZipFile, name: str):
    """Some agencies enumerate every operating day and omit calendar.txt."""
    if name + ".txt" in archive.namelist():
        with archive.open(name + ".txt") as raw:
            yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig"))


def service_days(archive: ZipFile, start: date):
    """Return service-day offsets relative to the first displayed midnight.

    Include earlier departures for multi-day trains. Calendar exceptions
    override weekly rules before 24:xx or later calls move to the next day.
    """
    days = defaultdict(set)
    for row in table(archive, "calendar"):
        for offset in range(-3, 7):
            day = start + timedelta(days=offset)
            if row["start_date"] <= day.strftime("%Y%m%d") <= row["end_date"] and row[DAYS[day.weekday()]] == "1":
                days[row["service_id"]].add(offset)
    for row in table(archive, "calendar_dates"):
        offset = (date.fromisoformat(row["date"]) - start).days
        values = days[row["service_id"]]
        if row["exception_type"] == "1":
            values.add(offset)
        else:
            values.discard(offset)
    return days


def line_ids(feed: str, trip: dict[str, str]) -> tuple[str, ...]:
    """Resolve operator IDs and branches using the same service names as the atlas."""
    key = trip["route_id"]
    if feed == "marc" and trip["shape_id"] in {"116599", "116600"}:
        return ("marc-through",)
    if feed in DC_LINES:
        return (DC_LINES[feed][key],)
    if feed == "light":
        ends = trip["shape_id"].split("_")
        for end, line in [("PENN", "penn"), ("BWI", "bwi"), ("GB", "cromwell")]:
            if end in ends:
                return ("light-" + line,)
        # A short turn on the common trunk serves both mapped patterns.
        return ("light-bwi", "light-cromwell")
    if feed == "njt":
        key = {"3": "2", "12": "11"}.get(key, key)
    return (feed + "-" + key,)


def dc_codes(rows, feed: str) -> dict[str, int]:
    """Read the DC plan's ordered station IDs and account for shared platforms."""
    ids = {r["code"]: i for i, r in enumerate(rows)}
    codes = {r["source"].split(":")[1]: i for i, r in enumerate(rows) if r["source"].startswith(feed + ":")}
    if feed == "amtrak":
        codes.update(ids)
    codes.update({key: ids[code] for key, code in TRANSFERS.get(feed, {}).items() if code in ids})
    return codes


def platforms(archive: ZipFile, feed: str, codes: dict[str, int]):
    """Most feeds have a parent station. MARC instead names platforms by direction."""
    stops = list(table(archive, "stops"))
    if feed == "marc":
        # The final token identifies direction (nb, sb, etc.).
        marc = {s["stop_name"].rpartition(" ")[0]: codes[s["stop_id"]] for s in stops if s["stop_id"] in codes}
        return {s["stop_id"]: marc[s["stop_name"].rpartition(" ")[0]] for s in stops}
    return {s["stop_id"]: codes.get(s.get("parent_station") or s["stop_id"]) for s in stops}


def hour_mask(days: set[int], start: date, clock: str) -> list[int]:
    """Convert a GTFS time to local civil hours without wrapping out-of-week trips back into Monday."""
    extra, hour = divmod(int(clock.split(":")[0]), 24)
    result = [0] * 7
    for departure in days:
        offset = departure + extra
        if 0 <= offset < 7:
            result[(start.weekday() + offset) % 7] |= 1 << hour
    return result


def public_calls(archive: ZipFile, stops: dict[str, int | None]):
    """A scheduled pass without public pickup or drop-off is not a call."""
    for row in table(archive, "stop_times"):
        station = stops[row["stop_id"]]
        if station is None:
            continue
        times = {
            row[field]
            for field, rule in (("arrival_time", "drop_off_type"), ("departure_time", "pickup_type"))
            if row[field] and row.get(rule) != "1"
        }
        for clock in times:
            yield row["trip_id"], station, clock


def collect(archive: ZipFile, feed: str, codes: dict[str, int], calls: Calls, runs: Calls):
    """Accumulate public calls only, preserving asymmetric pickup and drop-off rules."""
    start = PATH_WEEK if feed == "path" else WEEK
    days = service_days(archive, start)
    stops = platforms(archive, feed, codes)
    trips = {t["trip_id"]: (line_ids(feed, t), t["service_id"]) for t in table(archive, "trips")}
    masks = {}
    trip_stops = defaultdict(set)
    trip_hours = defaultdict(lambda: [0] * 7)
    for trip_id, station, clock in public_calls(archive, stops):
        lines, calendar = trips[trip_id]
        key = (calendar, clock.split(":")[0])
        if key not in masks:
            masks[key] = hour_mask(days[calendar], start, clock)
        for line in lines:
            profile = calls.get(line, {}).get(station)
            if profile is None:
                continue
            trip = (line, trip_id)
            trip_stops[trip].add(station)
            for i, bits in enumerate(masks[key]):
                profile[i] |= bits
                trip_hours[trip][i] |= bits
    record_runs(trip_hours, trip_stops, runs)


def record_runs(trip_hours, trip_stops, runs: Calls):
    # A train can cross an hour boundary in the middle of its run. Record
    # its whole mapped journey separately so a time filter never invents
    # a turnback at the last platform reached before the hour changes.
    for trip, hours in trip_hours.items():
        for station in trip_stops[trip]:
            profile = runs[trip[0]][station]
            for i, bits in enumerate(hours):
                profile[i] |= bits


def compile_zone(root: Path, zone: str):
    """Build once from the cached feeds. An absent route means no usable timetable."""
    folder = root / "public/zones"
    rail = json.loads((folder / f"{zone}-rail.json").read_text())
    stations = rail["stations"]
    calls: Calls = {
        r["id"]: {i: [0] * 7 for part in r["stopSequences"] for i in part}
        for r in rail["routes"]
        if r["network"] != "air"
    }
    if zone == "dc":
        with (root / "data/dc/stations.csv").open() as f:
            rows = list(csv.DictReader(f))
        # WMATA's public geometry archive predates the current timetable.
        # Use published rail system hours only, explicitly marked approximate.
        for line, entries in calls.items():
            if line.startswith("metro-"):
                for profile in entries.values():
                    profile[:] = [0xFFFFE0] * 5 + [0xFFFFC3] * 2
    runs = deepcopy(calls)
    for feed in FEEDS[zone]:
        if zone == "ny":
            codes = {
                key.removeprefix(feed + "-"): i
                for i, s in enumerate(stations)
                for key in s["codes"]
                if key.startswith(feed + "-")
            }
        else:
            codes = dc_codes(rows, feed)
        with ZipFile(root / f"data/raw/{feed}.zip") as archive:
            collect(archive, feed, codes, calls, runs)
    profiles = {}

    def pack(entries: Calls):
        return {
            line: {i: profiles.setdefault(tuple(bits), len(profiles)) for i, bits in members.items()}
            for line, members in entries.items()
        }

    routes = pack(calls)
    spans = pack(runs)
    data = {"profiles": list(profiles), "routes": routes, "runs": spans}
    (folder / f"{zone}-hours.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    for region in FEEDS:
        compile_zone(Path(__file__).resolve().parents[1], region)
