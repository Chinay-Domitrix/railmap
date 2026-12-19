# Maintaining Railmap

The [local build](../README.md#run-locally) reads the snapshots in [public/zones](../public/zones). Refresh a snapshot
when the underlying service or geographic data changes.

## New York data sources and coverage

The December 16, 2026 snapshot covers commuter rail to its outer terminals and Amtrak as far as Trenton, Poughkeepsie,
and New Haven. Lines represent passenger services. Each line can combine several stopping patterns, and a station
complex can have multiple platform records.

| Source                                                                                                      | Use                                                                       |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [MTA](https://www.mta.info/developers)                                                                      | NYC Subway, Staten Island Railway, Long Island Rail Road, and Metro-North |
| [NJ Transit](https://www.njtransit.com/rail_data.zip)                                                       | Commuter rail and light rail                                              |
| [Amtrak](https://content.amtrak.com/content/gtfs/GTFS.zip)                                                  | Intercity services within the zone                                        |
| [PATH](https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/14843/PATHGTFS.zip)                | PATH routes and stations                                                  |
| [511NY archive](https://s3.amazonaws.com/datatools-511ny/public/Airtrain_JFK.zip)                           | JFK AirTrain                                                              |
| © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)                                     | Newark AirTrain stops                                                     |
| [U.S. Census Bureau](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html) | County boundaries and water polygons for shorelines and state borders     |

The Meadowlands spur, Waterbury branch, and Newark AirTrain have approximate alignments. The JFK feed is archived.
Verify airport stops against current operator information when refreshing the data.

## Washington data sources and coverage

The December 17, 2026 snapshot covers all six Metrorail lines, MARC and Virginia Railway Express to their outer
terminals, Baltimore's two local rail systems, and the Dulles AeroTrain. Amtrak coverage extends to Perryville,
Martinsburg, Culpeper, and Spotsylvania. A route combines its stopping patterns, so individual trains can skip stations.
The Lorton Auto Train terminal and Lorton VRE station are separate.

| Source                                                                                                                                                          | Use                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [WMATA](https://developer.wmata.com/) via [Mobility Database](https://mobilitydatabase.org/feeds/gtfs/mdb-1847)                                                 | Station locations and track geometry from the 2024 rail archive. Service patterns follow the [Metro system map](https://www.wmata.com/schedules/maps/). |
| [Maryland Transit Administration](https://www.mta.maryland.gov/developer-resources)                                                                             | MARC, including the [Brunswick–Camden through train](https://www.mta.maryland.gov/Brunswick-Camden), Metro SubwayLink, and Light RailLink               |
| [VRE schedules](https://www.vre.org/schedule/) and [feed](https://gtfs.vre.org/containercdngtfsupload/google_transit.zip)                                       | Manassas and Fredericksburg lines                                                                                                                       |
| [Amtrak](https://content.amtrak.com/content/gtfs/GTFS.zip)                                                                                                      | Intercity stops, the Auto Train approach, and the route to Culpeper. Trains on MARC or VRE tracks use the corresponding commuter rail geometry.         |
| [Metropolitan Washington Airports Authority](https://www.flydulles.com/travel-information/services-amenities/aerotrain-washington-dulles-international-airport) | Approximate AeroTrain alignment and airside stops                                                                                                       |
| [U.S. Census Bureau](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html)                                                     | County and water polygons                                                                                                                               |

## Regional snapshots

The December 18, 2026 snapshots cover passenger rail in the regions below. The source notes for each map link to the
available sources and identify approximate alignments. The map ends at a regional boundary even when a train runs
farther. Intercity services can therefore appear in more than one zone.

| Map and sources                                       | Coverage                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [Metro Atlanta](../public/zones/atl-sources.html)     | MARTA rail, Atlanta Streetcar, Crescent to Gainesville, ATL SkyTrain and Plane Train                               |
| [Greater Boston](../public/zones/bos-sources.html)    | MBTA subway, Green Line, Mattapan Line, Commuter Rail, CapeFLYER and Amtrak                                        |
| [Chicagoland](../public/zones/chi-sources.html)       | CTA, Metra, both South Shore corridors, Amtrak and O’Hare airport trains                                           |
| [Greater Cleveland](../public/zones/cle-sources.html) | RTA Red, Blue, Green and Waterfront lines, Lake Shore Limited and Floridian                                        |
| [Cuba](../public/zones/cu-sources.html)               | Ferrocarriles de Cuba, regional routes, Havana suburban trains and the Hershey–Jaruco electric branch              |
| [Oʻahu](../public/zones/hon-sources.html)             | Skyline from East Kapolei to Kalihi Transit Center                                                                 |
| [SoCal](../public/zones/la-sources.html)              | Metro Rail, Metrolink, Arrow, Amtrak and Angels Flight                                                             |
| [South Florida](../public/zones/mia-sources.html)     | Metrorail, Metromover, Tri-Rail, Brightline, Amtrak, MIA Mover and Skytrain                                        |
| [Delaware Valley](../public/zones/phl-sources.html)   | SEPTA Metro and Regional Rail, PATCO, NJ Transit Atlantic City Rail Line and River LINE, Amtrak                    |
| [Bay Area](../public/zones/sf-sources.html)           | BART, Muni Metro, streetcars and cable cars, VTA, Caltrain, SMART, ACE, Amtrak including Gold Runner, SFO AirTrain |
| [Área Metro](../public/zones/sju-sources.html)        | Tren Urbano between Bayamón and Sagrado Corazón                                                                    |
| [Gran Santo Domingo](../public/zones/do-sources.html) | Metro lines 1 and 2, including the extension to Los Alcarrizos                                                     |

These maps are maintained as snapshots in `public/zones`. The New York and Washington import commands below only rebuild
those two regions. For a GTFS update, match the station’s `codes` to the operator's GTFS parent station or platform.
Keep existing array indices when changing a stop. Check each direction for one-way platforms and branches before editing
the ordered sections. Preserve a loop's return to the first station. A route ID can represent multiple services in a
feed. Miami's Orange Line trips serve the airport, while Green Line trips serve Palmetto. Metrolink lists Arrow trips
under the San Bernardino Line. Separate those trips before assigning calls to the map's route IDs.

Update the geographic endpoints, diagram segments and timetable together. Check station placement on both sides of state
lines with `uv run --locked python -m unittest tests.test_borders tests.test_metros`. The build also checks the
schematic shoreline and fits labels on the full-network posters. See [Editing the rail map](cartography.md) for
coordinate systems and drawing conventions.

### Average daily rail ridership

The zone switcher lists the busiest regions first. To update `averageDailyRidership` in the
[zone index](../public/zones/index.json), divide each region’s annual rail boardings by the number of calendar days in
the same year and round to the nearest whole trip. The figures below use 2025, so the divisor is 365. A rider who
transfers can count more than once. Weekends and holidays count toward the average.

| Zone               |    2025 trips | Trips per day | NTD agency IDs or source                           |
| ------------------ | ------------: | ------------: | -------------------------------------------------- |
| Tri-State Area     | 2,649,611,212 |     7,259,209 | 20008, 20078, 20080 except YR, 20098, 20099, 20100 |
| DMV & Baltimore    |   206,327,811 |       565,282 | 30030, 30034, 30073                                |
| Greater Boston     |   181,193,301 |       496,420 | 10003                                              |
| Chicagoland        |   178,471,554 |       488,963 | 50066, 50104, 50118                                |
| Bay Area           |   122,809,226 |       336,464 | 90003, 90013, 90015, 90134, 90182, 90299           |
| Delaware Valley    |   109,605,082 |       300,288 | 20075, 20080 YR only, 30019                        |
| Gran Santo Domingo |   103,427,491 |       283,363 | [Metro lines 1 and 2][metro-do]                    |
| SoCal              |    74,552,252 |       204,253 | 90151, 90154                                       |
| Metro Atlanta      |    31,008,675 |        84,955 | 40022                                              |
| South Florida      |    27,326,286 |        74,867 | 40034, 40077                                       |
| Área Metro         |     5,156,088 |        14,126 | 40094                                              |
| Greater Cleveland  |     3,618,173 |         9,913 | 50015                                              |
| Cuba               |    ≈2,900,000 |        ≈7,945 | [ONEI, table 13.1][rail-cu]                        |
| Oʻahu              |     1,695,875 |         4,646 | 90002                                              |

For US zones, sum monthly unlinked passenger trips (`upt`) in the [Federal Transit Administration’s adjusted ridership
data][ntd-monthly] for the listed agencies. Include all types of service for rail modes `CC`, `CR`, `HR`, `LR`, `MG`,
`SR` and `YR`. This includes commuter rail and public people movers. It excludes intercity trains and standalone airport
shuttles. The FTA revises earlier months, so record the release when refreshing the figures. This table uses the
December 1, 2026 update to the dataset.

Washington includes Baltimore. Count NJ Transit’s River LINE (`YR`) with Philadelphia and its other rail modes with New
York. The agency totals combine the Atlantic City Line with other commuter trains, so those trips count toward New York.
Santo Domingo excludes cable cars. Cuba covers the national passenger railway, for which ONEI publishes ridership
rounded to the nearest tenth of a million.

[ntd-monthly]: https://data.transportation.gov/d/8bui-9xvu
[metro-do]: https://eldinero.com.do/355527/tarifa-del-metro-de-santo-domingo-costaria-rd41-88-con-ajuste-por-inflacion/
[rail-cu]: https://www.onei.gob.cu/publicaciones/transporte-y-seguridad-vial-2025/

### Cuba and the Dominican Republic

The `cu-*` and `do-*` maps use © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) data from
Geofabrik’s [Cuba](https://download.geofabrik.de/central-america/cuba.html) and
[Hispaniola](https://download.geofabrik.de/central-america/haiti-and-domrep.html) extracts. The adapted geographic and
schematic data in [public/zones](../public/zones) are available under the
[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

Station codes beginning with `osm:n` identify the source node. Follow the ways in each passenger route relation between
successive stations. Preserve common vertices where services share track, even when one train skips stops. Check the
station order against both the diagram and the service list before replacing a snapshot.

- Cuba’s 28 corridors include intermittent services. The route notes identify unconfirmed operations. National trains
  run on specific dates, so a weekly schedule would show trains on days when they do not run. Leave the timetable unset
  until dated service can be represented. The geographic poster has a separate Havana panel.
- In Santo Domingo, both lines use the same station record at Juan Pablo Duarte. Línea 2 runs through María Montez to
  Los Alcarrizos. The local hour filter uses OPRET’s system hours. A partially served hour is included, so the 10 PM
  slot appears on weekdays when service ends at 10:30 PM.

## Python setup

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and run these commands from the repository root.
uv selects Python 3.11 or later and creates a project environment in `.venv`.

```sh
uv sync --locked
pnpm run check:python
```

`uv sync --locked` installs the versions recorded in [uv.lock](../uv.lock) and removes unrelated packages from the
project environment. `uv run --locked` selects that environment automatically and fails if the lockfile needs updating.
To run either check independently, use `uv run --locked ruff check` or `uv run --locked ty check`.

## Refresh the Washington data

The [corridor plan](cartography.md#washington-corridor-plan) specifies which scheduled services and stop patterns appear
on the map. The importer reads coordinates and traces from the cached GTFS feeds. Check the plan against operator
schedules when updating a snapshot. Shape and platform IDs can change between releases. The Metro archive supplies
geometry only.

```sh
uv run --locked python scripts/fetch.py --dc --refresh
uv run --locked python scripts/coast.py --dc
uv run --locked python scripts/borders.py
uv run --locked python scripts/washington.py
pnpm build
pnpm test
```

Omit `--refresh` to reuse cached archives. Both regions share the Amtrak and national county files. Review the changes
in `public/zones/dc-*.json` and update the snapshot date in [services.json](../data/dc/services.json) when the service
review is complete.

## Service hours

A zone can supply a `timetable` file and a `scheduleNote` in the [zone index](../public/zones/index.json). The default
map includes every service. Hourly views use local clock time and combine both travel directions. The current sample
covers December 16–22, 2026. PATH uses November 2–8 because its feed ends before the main sample. Metrorail uses
[WMATA's published operating hours](https://www.wmata.com/news/metrorail-service-changes-take-effect-sunday-june-22.html)
for the whole system. Individual stations can open later or close earlier. Airport shuttles without a usable timetable
appear only in **All hours**.

Use the time zone of the map, indicated by `localTime` in the registry. Convert GTFS times from the agency's time zone
before deciding which local day and hour gets each call. The Amtrak feed uses Eastern time even on its California
routes. The Chicago map uses Central time throughout, including stops across the Eastern time boundary. Seasonal and
event services without trips in the sample week appear only in **All hours**.

For New York and Washington, cache the rail archives for both regions and run the following command.

```sh
uv run --locked python scripts/timetable.py
```

Check that the sample weeks in [the compiler](../scripts/timetable.py) fall within the feeds' validity periods and
update both schedule notes. Compare the output against the previous snapshot for unexpected missing services. The
compiler resolves [GTFS](https://gtfs.org/documentation/schedule/reference/) service calendars and exceptions before
assigning overnight trips to civil days. It includes an arrival when passengers can alight and a departure when
passengers can board. A profile contains seven 24-bit masks, Monday first, with midnight in the low bit. The URL
parameter `hour` runs from 0 (Monday at midnight) to 167 (Sunday at 11 PM).

The `routes` table maps each station call to its profile. The `runs` table covers whole trips that serve the zone during
that hour. This keeps a train crossing an hour boundary from appearing to turn back between stops. The
[map compiler](../scripts/short-turns.ts) uses these patterns to trim the selected line to the branches in use. The
overview preserves the underlying corridors of active lines. Full-network posters always include all hours.

## Refresh the New York data

Install `curl` and run the following from the repository root. The first command replaces cached archives in
`data/raw/`. Omit `--refresh` to reuse existing archives and fetch only missing ones. The remaining scripts rewrite the
shoreline, rail catalog, and schematic in `public/zones/`.

```sh
uv run --locked python scripts/fetch.py --refresh
uv run --locked python scripts/coast.py
uv run --locked python scripts/borders.py
uv run --locked python scripts/rail.py
uv run --locked python scripts/diagram.py
```

Review the generated changes before publishing.

- Compare operator IDs, station indices, and route membership with the preceding snapshot. Saved links identify a
  station by its index.
- Review the [stop ordering rules](../scripts/stop_order.py) when timetables change. LIRR express trips use physical
  station order to resolve ties. Northeast Regional trips use station order to determine direction. JFK AirTrain and
  Hudson–Bergen Light Rail retain complete trips to represent loops and turnbacks.
- Assign new or moved stops in [the diagram generator](../scripts/diagram.py) and rerun it. The generator validates
  segment angles, station positions, and route endpoints.
- Update the snapshot date above, [in-app source notes](../public/zones/ny-sources.html), and temporary service
  annotations. Run the [visual checks](cartography.md#inspecting-a-build) and inspect the downloads.

## Dependency review

[Dependabot](../.github/dependabot.yml) combines scheduled pnpm, uv and GitHub Actions updates in one weekly pull
request. [A push to `main` that changes a dependency file](../.github/workflows/dependency-updates.yml) also requests
the same batch. GitHub runs one resolver per ecosystem and combines the proposed changes in the `railmap` group. Editing
the Dependabot configuration triggers a native refresh. Security updates can arrive separately between scheduled checks.

Review breaking changes, check that workflow actions retain full commit pins, and verify both lockfiles install in
frozen or locked mode.

Use `pnpm list --depth Infinity` to review the resolved packages and `pnpm why <package>` to trace which dependency
brings one in. Check registry deprecations, upstream support and release activity, and adoption before adding or
upgrading a package. Review the [JPEG XL encoder](../vendor/libjxl/README.md) separately from the package registries.

[pyproject.toml](../pyproject.toml) declares the map generators' dependencies and the `dev` group for Ruff, ty and
coverage.py. Use `uv tree --locked` to inspect the dependency tree and `uv audit --locked` to check for known
vulnerabilities. To update a single package, run `uv lock --upgrade-package <name>`. Review the changes to the resolved
versions and SHA-256 hashes in `uv.lock`, then repeat the [Python setup](#python-setup) checks.

Run `pnpm install --frozen-lockfile` and `pnpm audit` after a lockfile change. The
[pnpm settings](../pnpm-workspace.yaml) limit install scripts, enforce a one-day release delay, block non-registry
transitive sources, and reject downgrades in publisher trust.

Wrangler loads the Cloudflare SDK's web runtime. Its pinned SDK also imports a fallback for older Node versions that
pulls in an archived DOMException polyfill. The [SDK patch](../patches/cloudflare@5.2.0.patch) selects the web runtime
for both module formats. The matching pnpm overrides omit the unused polyfills. When upgrading Wrangler, check whether
the patch and overrides can be removed together, then run `pnpm exec wrangler deploy --dry-run` against a fresh build.

## Coverage and SonarQube Cloud

Run `pnpm run coverage` with Chromium and the locked Python environment installed. This builds the maps, captures every
sheet level, runs the test suites and writes `coverage/lcov.info` and `coverage/python.xml`. The browser and Node report
V8 execution ranges. [The reporter](../tests/report.mjs) merges them and maps the bundles back to source files. The
[test builds](../tests/scenarios.mjs) in `.generated/` exercise the compiler with small inputs and the browser with an
extra zone. They never enter `dist/`. Python uses coverage.py with branch measurement. Run a normal `pnpm build` before
serving a release so that the browser bundles are minified and contain no source maps.

[GitHub Actions](../.github/workflows/quality.yml) runs tests and checks line and branch coverage on pull requests. The
coverage check requires every source file and rejects any missed line or branch. Report generation runs independently of
that threshold so a failing check still produces diagnostics.

On `main`, a separate job uploads both reports to
[SonarQube Cloud](https://sonarcloud.io/project/overview?id=Chinay-Domitrix_railmap). Once Sonar has processed the
commit and both checks have finished, the workflow deletes that run's two coverage artifacts, even if a threshold
failed. Pull request reports and reports from interrupted uploads expire after one day. To regenerate deleted reports,
rerun all jobs. [Scanner settings](../sonar-project.properties) define the project, source roots and report locations.
Leave automatic analysis disabled under **Administration → Analysis Method** to avoid competing scans. The scanner reads
`SONAR_TOKEN` from the GitHub environment `sonar`, restricted to the `main` branch. To rotate the token, replace that
environment secret, confirm a successful upload, then revoke the old token.

The Free plan uses the built-in Sonar way gate. The [Sonar policy check](../tests/quality.py) verifies the analysis
revision and applies these stricter limits to both new and overall code.

| Measure                                   | Required result                            |
| ----------------------------------------- | ------------------------------------------ |
| Overall and condition coverage            | 100% with no uncovered lines or conditions |
| Duplication                               | 0% with no duplicated lines                |
| Security, reliability and maintainability | A in each category                         |
| Open issues                               | 0                                          |

The check reads raw counts alongside percentages so rounding cannot hide a miss. Changes with no new executable lines
have no new coverage percentage. To check the latest analysis from its exact commit, run
`GITHUB_SHA=$(git rev-parse HEAD) uv run --locked python tests/quality.py sonar`.

## Benchmark map delivery

The [delivery guide](delivery.md) describes the catalog, vector fragments, cache limits and release snapshots. Save a
production build before changing the generator or viewer, then run the same driver against both directories. Keep other
builds and browser sessions idle during timing runs.

```sh
pnpm build
mkdir -p .local/baseline
cp -a dist .local/baseline/
# Build the revision under test after switching branches.
pnpm build
pnpm exec node tests/delivery.bench.mjs .local/baseline 5 all > .local/before.jsonl
pnpm exec node tests/delivery.bench.mjs . 5 all > .local/after.jsonl
pnpm exec node tests/delivery-report.mjs .local/before.jsonl .local/after.jsonl > .local/timings.json
pnpm exec node tests/delivery-report.mjs --check-ceiling .local/after.jsonl > .local/ceiling.json
pnpm test:artwork . .local/baseline
```

The first argument is the directory containing `dist/`. Use `live` with the private check credential to measure the
deployed atlas. The third argument selects `desktop`, `mobile`, `cpu`, `constrained` or `all`. Each repetition opens a
new browser context, revisits a warm map, then clears the browser cache for the detailed station link. During the first
navigation the driver holds the speculative geographic fetch until the projection button is activated. It checks for a
real SVG transfer on both cold switches and records destination bitmap paints separately. Frame samples include the full
gesture. The settle interval starts at the last input. The summary keeps the slowest observation and reports each missed
budget. For runs without network throttling every timed operation also has a one-second ceiling, including runs with a
CPU or memory limit. The `--check-ceiling` option exits with an error on a breach and still writes the report. Use it on
the candidate separately so a slower reference run cannot fail the check.

To sample retained memory, repeat the measurements separately with `--retained` after the profile name, for example
`pnpm exec node tests/delivery.bench.mjs . 3 desktop --retained > .local/heap.jsonl`. This asks Chromium to collect
garbage before each heap reading. Compare the `heap` and `embedder` fields in these runs. Use the ordinary runs for
latency because garbage collection changes the timing of subsequent operations.

The artwork check compares each native sheet in both palettes with the complete drawing using the same Chromium and
font. Omit the baseline path to compare with the same build's reference SVGs. Pass a comma-separated list of zone IDs as
a third argument to narrow the run. Review the screenshots and pixel counts in `.local/stream/audit/`. The comparison
records even one-step channel rounding and fails on larger color differences or more than one changed pixel per 100,000.
Run this separately from the timing suite.

### Compare releases on a private Worker

Use a fresh name in the project's `chinay.workers.dev` account. The staging script creates a separate credential in
`.local/stream/stage/.local/checks/` and limits the test client to the generated host. The preview contains only the two
regions exercised by the benchmark. To compare versions, repeat the staging, deployment and measurement steps with the
second build root and a new output file. Keep the Worker name and the viewport the same.

```sh
name=railmap-stream-bench-$(git rev-parse --short HEAD)
stage=.local/stream/stage
pnpm exec node tests/stage.mjs . "$name" viewer
pnpm exec wrangler deploy --config "$stage/wrangler.json" --secrets-file "$stage/.local/checks/.dev.vars"
pnpm exec node tests/delivery.bench.mjs stage 3 desktop > .local/preview.jsonl
```

The optional [storage benchmark](delivery.md#cloudflare-delivery-comparison) needs a new, private R2 bucket with that
same name. Use a build with the partitioned New York atlas. Stage it with `storage` in place of `viewer`. Upload
`$stage/public/sample/*.json` to the bucket using each filename as its key and `$stage/packed` as the key `packed`. Use
`pnpm exec wrangler r2 object put "$name/$key" --file "$file" --remote` for each file. Deploy the generated
configuration as above, then run `pnpm exec node tests/storage.bench.mjs > .local/storage.jsonl`. Round zero warms the
three paths. Compare rounds one through ten.

After testing, delete the temporary Worker using `pnpm exec wrangler delete --config "$stage/wrangler.json"`. If you ran
the R2 comparison, remove the six test objects and the temporary bucket. Keep credentials out of the benchmark output
and version control.

## Measure a cold zone switch

Run `pnpm build` followed by `pnpm bench:cold`. Use `RAILMAP_LIVE=1 pnpm bench:cold` with the
[check credential](#check-the-deployed-atlas) to measure the deployed atlas. Add `--repeat-each=3` for three passes. Run
these checks separately from coverage builds and other CPU-intensive work.

The benchmark opens a fresh Chromium context for each city, projection and viewport combination. It starts in the other
city and checks that no destination files have been requested before selection. Timing runs from the click to the first
rendering opportunity with the requested SVG mounted and the controls available. The preview image cannot satisfy the
check. Each sample must finish within **250 ms**, including network time after the click. The separate targets for a
prepared switch and first contentful paint are 50 ms and 100 ms, respectively.

## Publish to Cloudflare

[wrangler.jsonc](../wrangler.jsonc) configures the Worker to serve `dist/` at `railmap.chinay.dev`.

Authenticate Wrangler with access to the Cloudflare account that owns the domain. If you have multiple accounts, set
`CLOUDFLARE_ACCOUNT_ID` in the ignored `.env` file. After a build, check the package with
`pnpm exec wrangler deploy --dry-run`.

With [uv installed](#python-setup), run `pnpm run deploy`. The command runs the locked versions of Ruff and ty, builds
the maps, and runs Playwright. Wrangler publishes only after all checks pass. Keep the publishing checkout's
`.local/releases/current` between releases so open tabs can finish loading the previous atlas.

### Check the deployed atlas

Run `pnpm test:live` to exercise desktop, mobile and keyboard navigation between regions. For other tests, run
`pnpm exec playwright test --config tests/live.config.ts` with the desired test file and filter.

Playwright reads the password from `.local/checks/.env` and restricts HTTP Basic authentication to
`https://railmap-checks.chinay.workers.dev`. The [check Worker](../scripts/check-worker.mjs) accepts only GET and HEAD.
It forwards the path and query through a
[service binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/) to the
deployed `railmap` Worker. These tests cover production assets. Check DNS, caching and firewall behavior separately on
`railmap.chinay.dev`.

### Issue or rotate the check credential

The check Worker accepts one credential at a time. To rotate it, move the existing `.local/checks` directory to a
private backup outside the checkout. The generator refuses to overwrite an existing directory. Run the following from
the repository root with Wrangler authenticated to the account hosting Railmap.

```sh
pnpm exec node scripts/create-check-credential.mjs
pnpm run check:python
pnpm exec wrangler deploy --config wrangler.checks.jsonc --secrets-file .local/checks/.dev.vars
pnpm test:live
```

Only the SHA-256 verifier and the 365-day expiration in `.local/checks/.dev.vars` go to Wrangler. Keep both local files
private. A successful deployment invalidates the previous password. Discard the old backup once the live checks pass. To
revoke access without a replacement, disable the `workers.dev` route for `railmap-checks` in Cloudflare.

## Measure interaction under memory pressure

Run `node tests/interaction.bench.mjs` after a production build. An optional first argument points to another built
checkout. Compare runs on the same idle machine. The script opens both New York projections near Penn Station, reports
the number of mounted map elements, and samples 48 frames each of dragging, dragging twice and wheel zoom plus ten
station changes. The `regrab` sample crosses the loaded margin, pauses for six frames and returns to the starting point.
Check the maximum frame interval as well as the median. A single slow frame between drags can delay the next press.
During continuous movement and a brief pause under 150 ms, `viewBoxWrites` and `replacements` should stay at zero. The
counters stop before the final redraw at native resolution. Separate station selections may trigger redraws. Station
samples end on the animation frame after the selected card title changes. Input is dispatched in the page, so these
numbers exclude physical input and display latency.

The Chromium session advertises a 2 GiB memory tier, requests a 96 MiB V8 old-space limit and a 64 MiB GPU budget,
throttles the CPU threefold and sends a moderate memory pressure notification. These settings exercise the constrained
cache and gesture code. They cannot reproduce every device's memory limits or compositor.
