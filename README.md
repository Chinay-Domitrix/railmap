# Railmap

[Railmap](https://railmap.chinay.dev) opens on a traditional passenger rail diagram of greater New York. Geographic mode
uses the same station and service records in a Mercator projection. Search by station, line or operator, select a
station for connections, or choose an operator in the network panel. Selecting a line highlights its path and lists
stations in travel order, with separate sections for branches. Each eye changes layer visibility. The URL fragment
retains the view and selection.

## Run locally

Use Node 24 or newer and the pnpm version in `package.json`. The checked-in zone files are enough for a build. Chromium
renders the full-map PNG and JPEG files at build time.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
pnpm test
pnpm preview
```

`pnpm dev` runs a fresh build and starts the preview. Rebuild after editing the drawing or the data. To test a running
instance, set `RAILMAP_URL` to its origin and run `pnpm test`.

## Code quality

Railmap uses [SonarQube Cloud automatic analysis](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/automatic-analysis)
through the GitHub integration. After importing the repository, keep Automatic Analysis enabled under
Administration → Analysis Method. The integration reads [`.sonarcloud.properties`](.sonarcloud.properties)
from the repository root. It analyzes the viewer and build scripts as source and classifies the Playwright
specifications as tests. No scanner workflow or repository token is needed.

Run `pnpm run check:python`, `pnpm build` and `pnpm test` locally to check Python, compile the maps and exercise
the browser. These checks also run before deployment. Automatic analysis does not execute the Playwright suite.

## Rendering and downloads

See the [cartography guide](docs/cartography.md) for coordinate conventions, corridor ordering, label placement,
waterway checks and the SVG contract. Run `pnpm inspect:maps` after a build to capture all 18 New York levels in
Chromium, including close-ups of crowded junctions and the harbor.

- `scripts/generate.tsx` lays out the lines, stops and labels at eight schematic and ten geographic scales, writes a
  compact search index and renders the initial HTML and SVG. Source geometry stays in the build. The build measures the
  outer label bounds and checks all schematic station positions against the shoreline. Shared corridors are split at
  merges and drawn as parallel bands through bends. The browser hydrates React controls built with Radix UI primitives
  and cmdk.
- Panning changes the SVG viewBox. After a zoom, the viewer requests the closest prebuilt detail level. Zoom stops at
  the last useful scale for each projection. Mobile zoom is capped at three quarters of that scale. Shared tracks have
  hit areas listing the services available there. Search includes station records omitted from the overview to prevent
  collisions.
- **Full network** downloads a prebuilt, self-contained SVG, PNG, lossless JPEG XL or lossy JPEG.
  `scripts/downloads.mjs` uses Chromium and the libjxl WebAssembly encoder from jsquash. Its local cache is keyed by SVG
  and encoder script content.
- **Current view** saves the visible portion with the selected layers and an optional map key. SVG keeps the vectors and
  embeds Inter. Rasterization runs locally only on request. Only a custom JPEG XL download loads the browser encoder,
  which runs in a separate Web Worker. No export job or user selection is sent to a rendering service.

### Shared corridors

Both views build a graph before drawing the SVGs. In the schematic, give shared segments an identical centerline, even
if the paths run in opposite directions or one service joins partway along a segment. In Geographic, the build looks for
sustained agreement in position and heading between projected feed shapes. It keeps the original geographic records for
search and station locations. A single crossing does not join two lines.

The build follows each pair of services to the next fork to choose their order, then offsets the lines through curves
and joins. Services with the same operator and display color share a stripe. Selecting a corridor lists its visible
services. A white gap distinguishes a crossing from a transfer. Geographic offsets help distinguish routes and do not
represent surveyed track spacing.

## Add a zone

1. Append a unique entry to `public/zones/index.json`. Use a short URL-safe ID and give it a name, center, initial width
   in longitude degrees, polygon boundary and optional mobile center. The first entry is the landing view.
2. Supply the files referenced by `rail`, `coast`, `annotations` and `sourceNotes`. See the types in `src/geo.ts`. Use
   WGS84 pairs in longitude, latitude order throughout. A coast is a list of land polygons, each with an exterior ring
   followed by holes. A route has one or more polylines and ordered `stopSequences` containing station indices.
   Station route IDs must match the route table and each route’s list must cover all its stops. Keep station
   order stable for saved station links. Source notes are trusted, locally authored HTML.
3. Use the same real-world anchors for any service crossing between zones. The build projects all geographic coordinates
   with the same transform. The boundary masks outside detail, leaving subdued context around it. Zones are selected
   independently. A seamless continent-wide viewer would also need cross-zone station identifiers and adjoining tile
   loading.
4. Optionally provide both `diagram` and `paper`. The schematic pairs the geographic station indices with diagram
   positions and service segments. Paper supplies coast paths, labels, a focus, palette and bounds in diagram units. See
   `src/diagram.ts` and the New York example in `scripts/diagram.py`. Diagram distances are intentionally distorted. A
   zone without this artwork opens in Geographic mode.
5. Run the build, inspect every generated zoom level and the downloadable maps, and run the tests. New zones appear in the
   menu automatically.

## Refresh New York

The snapshot is dated December 16, 2026. Source links and caveats are in
[the map data notes](public/zones/ny-sources.html). The diagram shows simplified corridors, including shared trunks. It
does not describe every track, platform, service pattern or temporary closure. Amtrak coverage ends at Trenton, New
Haven and Poughkeepsie. Some station complexes have several records. The Meadowlands spur, Waterbury branch and Newark
AirTrain have approximate alignments. JFK uses an archived feed.

To update the inputs, install Python 3.11 or newer and curl, then run these commands from the project root.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements.txt
.venv/bin/python scripts/fetch.py --refresh
.venv/bin/python scripts/coast.py
.venv/bin/python scripts/rail.py
.venv/bin/python scripts/diagram.py
pnpm build
pnpm test
```

The ZIP cache lives under `data/raw`. Omit `--refresh` to reuse it. Check operator ID and station changes before
publishing. The diagram compiler checks its 45-degree turns and fails when a station has no assigned position. Update
the source notes and any temporary service annotations with the new snapshot.

## Publish

`wrangler.jsonc` configures the Cloudflare Worker, its static asset directory and the custom domain. No R2 binding or
application secret is needed. Authenticate Wrangler for the account that owns the zone. To select an account
explicitly, set `CLOUDFLARE_ACCOUNT_ID` in the local, ignored `.env` file. Then run
`pnpm exec wrangler deploy --dry-run` against a built site. Install Ruff and ty on the command path. Run
`pnpm run deploy` to run both checks, build the maps, run browser tests and publish. A failure stops the release.
