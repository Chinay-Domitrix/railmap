# Maintaining Railmap

The [local build](../README.md#run-locally) reads the snapshots in [public/zones](../public/zones).
Refresh a snapshot when the underlying service or geographic data changes.

## New York data sources and coverage

The December 16, 2026 snapshot covers commuter rail to its outer terminals and Amtrak as far as Trenton,
Poughkeepsie, and New Haven. Lines represent passenger services. Each line can combine several stopping
patterns, and a station complex can have multiple platform records.

| Source | Use |
| --- | --- |
| [MTA](https://www.mta.info/developers) | NYC Subway, Staten Island Railway, Long Island Rail Road, and Metro-North |
| [NJ Transit](https://www.njtransit.com/rail_data.zip) | Commuter rail and light rail |
| [Amtrak](https://content.amtrak.com/content/gtfs/GTFS.zip) | Intercity services within the zone |
| [PATH](https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/14843/PATHGTFS.zip) | PATH routes and stations |
| [511NY archive](https://s3.amazonaws.com/datatools-511ny/public/Airtrain_JFK.zip) | JFK AirTrain |
| © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | Newark AirTrain stops |
| [U.S. Census Bureau](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html) | County boundaries and water polygons for geographic shorelines |

The Meadowlands spur, Waterbury branch, and Newark AirTrain have approximate alignments. The JFK feed is
archived. Verify airport stops against current operator information when refreshing the data.

## Python setup

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and run these commands from the
repository root. uv selects Python 3.11 or later and creates a project environment in `.venv`.

```sh
uv sync --locked
pnpm run check:python
```

`uv sync --locked` installs the versions recorded in [uv.lock](../uv.lock) and removes unrelated
packages from the project environment. `uv run --locked` selects that environment automatically and
fails if the lockfile needs updating. To run either check independently, use `uv run --locked ruff check`
or `uv run --locked ty check`.

## Refresh the New York data

Install `curl` and run the following from the repository root.
The first command replaces cached archives in `data/raw/`. Omit `--refresh` to reuse existing archives
and fetch only missing ones. The remaining scripts rewrite the shoreline, rail catalog, and schematic
in `public/zones/`.

```sh
uv run --locked python scripts/fetch.py --refresh
uv run --locked python scripts/coast.py
uv run --locked python scripts/rail.py
uv run --locked python scripts/diagram.py
```

Review the generated changes before publishing.

- Compare operator IDs, station indices, and route membership with the preceding snapshot. Saved links
  identify a station by its index.
- Review the [stop ordering rules](../scripts/stop_order.py) when timetables change. LIRR express trips
  use physical station order to resolve ties. Northeast Regional trips use station order to determine
  direction. JFK AirTrain and Hudson–Bergen Light Rail retain complete trips to represent loops and turnbacks.
- Assign new or moved stops in [the diagram generator](../scripts/diagram.py) and rerun it. The generator
  validates segment angles, station positions, and route endpoints.
- Update the snapshot date above, [in-app source notes](../public/zones/ny-sources.html), and temporary
  service annotations. Run the [visual checks](cartography.md#inspecting-a-build) and inspect the downloads.

## Dependency review

Use `pnpm list --depth Infinity` to review the resolved packages and `pnpm why <package>` to trace
which dependency brings one in. Check registry deprecations, upstream support and release activity,
and adoption before adding or upgrading a package. Review the [JPEG XL encoder](../vendor/libjxl/README.md)
separately from the package registries.

[pyproject.toml](../pyproject.toml) declares the map generators' dependencies and the `dev` group
for Ruff and ty. Use `uv tree --locked` to inspect the dependency tree and `uv audit --locked` to
check for known vulnerabilities. To update a single package, run `uv lock --upgrade-package <name>`.
Review the changes to the resolved versions and SHA-256 hashes in `uv.lock`, then repeat the
[Python setup](#python-setup) checks.

Run `pnpm install --frozen-lockfile` and `pnpm audit` after a lockfile change. The
[pnpm settings](../pnpm-workspace.yaml) limit install scripts, enforce a one-day release delay,
block non-registry transitive sources, and reject downgrades in publisher trust.

Wrangler loads the Cloudflare SDK's web runtime. Its pinned SDK also imports a fallback for older
Node versions that pulls in an archived DOMException polyfill. The [SDK patch](../patches/cloudflare@5.2.0.patch)
selects the web runtime for both module formats. The matching pnpm overrides omit the unused polyfills.
When upgrading Wrangler, check whether the patch and overrides can be removed together, then run
`pnpm exec wrangler deploy --dry-run` against a fresh build.

## Automatic analysis

[Railmap on SonarQube Cloud](https://sonarcloud.io/project/overview?id=Chinay-Domitrix_railmap) uses
[automatic analysis](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/automatic-analysis)
through the GitHub App. [`.sonarcloud.properties`](../.sonarcloud.properties) defines the source and
test paths. Check **SonarCloud Code Analysis** on GitHub for the result of a push to `main`.

The optional [SonarQube CLI](https://docs.sonarsource.com/sonarqube-cli) reads the project link from
[`.sonar-config.json`](../.sonar-config.json). After signing in, run `sonar quality-gate status` from
the repository root to retrieve the latest result. Manage automatic analysis under
**Administration → Analysis Method** in SonarQube Cloud.

## Publish to Cloudflare

[wrangler.jsonc](../wrangler.jsonc) configures the Worker to serve `dist/` at `railmap.chinay.dev`.

Authenticate Wrangler with access to the Cloudflare account that owns the domain. If you have multiple
accounts, set `CLOUDFLARE_ACCOUNT_ID` in the ignored `.env` file. After a build, check the package with
`pnpm exec wrangler deploy --dry-run`.

With [uv installed](#python-setup), run `pnpm run deploy`. The command runs the locked versions of
Ruff and ty, builds the maps, and runs Playwright. Wrangler publishes only after all checks pass.
