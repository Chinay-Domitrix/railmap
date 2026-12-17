# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Download original archives into an ignored local cache. Pass --refresh to update."""

import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAW = Path(__file__).resolve().parents[1] / "data/raw"
SOURCES = {
    "lirr": "https://rrgtfsfeeds.s3.amazonaws.com/gtfslirr.zip",
    "mnr": "https://rrgtfsfeeds.s3.amazonaws.com/gtfsmnr.zip",
    "subway": "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip",
    "njt": "https://www.njtransit.com/rail_data.zip",
    "path": "https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/14843/PATHGTFS.zip",
    "amtrak": "https://content.amtrak.com/content/gtfs/GTFS.zip",
    "jfk": "https://s3.amazonaws.com/datatools-511ny/public/Airtrain_JFK.zip",
    "county": "https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_county_500k.zip",
    "counties": "https://www2.census.gov/geo/tiger/TIGER2025/COUNTY/tl_2025_us_county.zip",
}

# Five-digit Census county or county-equivalent codes. coast.py uses the
# same list to replace coarse land with detailed land minus these waters.
WATER = [
    "36005",
    "36047",
    "36061",
    "36081",
    "36085",
    "36059",
    "36103",
    "36119",
    "36087",
    "36079",
    "36071",
    "36027",
    "36111",
    "34003",
    "34013",
    "34017",
    "34025",
    "34023",
    "34031",
    "34035",
    "34021",
    "34027",
    "34039",
    "34029",
    "34037",
    "34041",
    "34019",
    "09190",
    "09170",
    "09180",
    "09120",
    "09140",
    "09130",
]
for code in WATER:
    SOURCES[code] = (
        f"https://www2.census.gov/geo/tiger/TIGER2025/AREAWATER/tl_2025_{code}_areawater.zip"
    )


def fetch(item):
    """Cache a (source key, URL) pair as data/raw/<key>.zip.

    Keep the previous archive until the replacement passes the ZIP check.
    A failed download propagates to the thread pool and stops the refresh.
    """
    name, url = item
    path = RAW / f"{name}.zip"
    if path.exists() and "--refresh" not in sys.argv:
        return
    tmp = path.with_suffix(".download")
    subprocess.run(
        ["curl", "-fsSL", "--retry", "2", "--max-time", "120", url, "-o", str(tmp)],
        check=True,
    )
    if not zipfile.is_zipfile(tmp):
        raise ValueError(f"{name} did not return a ZIP archive")
    tmp.replace(path)
    print(name, path.stat().st_size, flush=True)


if __name__ == "__main__":
    RAW.mkdir(exist_ok=True, parents=True)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch, SOURCES.items()))
