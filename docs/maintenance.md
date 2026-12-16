# Maintaining Railmap

For local development, start with the [README](../README.md#run-locally). The checked-in snapshot in
[public/zones](../public/zones) lets contributors build the viewer without downloading feeds or signing in
to Cloudflare.

## New York data sources and coverage

The New York snapshot is dated December 16, 2026. It covers commuter rail to its outer terminals and Amtrak
as far as Trenton, Poughkeepsie, and New Haven. A station complex can have multiple records. The lines represent
passenger services, so a single line may combine stopping patterns and omit individual tracks and platforms.

| Source | Use |
| --- | --- |
| [MTA](https://www.mta.info/developers) | NYC Subway, Staten Island Railway, Long Island Rail Road, and Metro-North |
| [NJ Transit](https://www.njtransit.com/rail_data.zip) | Commuter rail and light rail |
| [Amtrak](https://content.amtrak.com/content/gtfs/GTFS.zip) and [PATH](https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/14843/PATHGTFS.zip) | Regional portions of Amtrak routes and the PATH network |
| [511NY archive](https://s3.amazonaws.com/datatools-511ny/public/Airtrain_JFK.zip) | JFK AirTrain |
| © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | Newark AirTrain stops |
| [U.S. Census Bureau](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html) | County boundaries and water polygons for geographic shorelines |

The Meadowlands spur, Waterbury branch, and Newark AirTrain have approximate alignments. Check airport stops
against current operator information when updating the map. The JFK feed is archived.

## Python setup

Use Python 3.11 or later. These commands create and activate a virtual environment in a POSIX shell.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r scripts/requirements.txt ruff ty
```

In a new shell, run `. .venv/bin/activate` to put the environment's Python, Ruff, and ty on your path.

## Refresh the New York data

Install `curl` and run the following from the repository root with the virtual environment active.
The first command replaces cached archives in `data/raw/`. Omit `--refresh` to reuse existing archives
and fetch only missing ones. The remaining scripts rewrite the shoreline, rail catalog, and schematic
in `public/zones/`.

```sh
python scripts/fetch.py --refresh
python scripts/coast.py
python scripts/rail.py
python scripts/diagram.py
```

Review changes in operator IDs, route membership, and station order. Station indices appear in saved links.
The diagram compiler checks turns, station positions, and route ends. Resolve new or moved stops in
[scripts/diagram.py](../scripts/diagram.py) before rebuilding. Update the snapshot date above,
[the in-app source notes](../public/zones/ny-sources.html), and any temporary service annotations.

Run the [build and visual checks](cartography.md#inspecting-a-build) and check the downloadable maps.

## Automatic analysis

When importing the GitHub repository into SonarQube Cloud, select
[automatic analysis](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/automatic-analysis)
under **Administration → Analysis Method**. The [repository settings](../.sonarcloud.properties)
identify application code, build scripts, and Playwright tests. SonarQube analyzes the source.
The release command runs Ruff, ty, and the browser tests locally.

## Publish to Cloudflare

[wrangler.jsonc](../wrangler.jsonc) serves the static files in `dist/` at `railmap.chinay.dev`.
The Worker needs no R2 binding or application secrets.

Authenticate Wrangler with access to the Cloudflare account that owns the domain. If you have multiple
accounts, set `CLOUDFLARE_ACCOUNT_ID` in the ignored `.env` file. After a build, check the package with
`pnpm exec wrangler deploy --dry-run`.

With Ruff and ty on your path, run `pnpm run deploy` to publish. It runs both Python checks, builds the
maps, and runs Playwright before calling Wrangler. Any failure stops the release.
