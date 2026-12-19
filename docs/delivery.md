# How the browser loads a map

A region has a single set of station and service IDs. Both projections use those IDs. The compiler decides where to draw
a line, station or label on the complete sheet before dividing it for delivery. Changing the camera never runs the
layout engine.

## From the build to the first frame

1. `scripts/generate.tsx` renders the initial HTML, UI, interactive SVGs, line overlays and poster artwork.
2. `scripts/measure.mjs` measures bounds with the bundled font in Chromium. It checks station placement, records the
   camera settings for each level and renders light and dark previews. It leaves the original drawings in `dist/zones/`
   for comparison, standalone clients and older tabs.
3. `scripts/atlas.mjs` writes the interactive files to `dist/atlas/<revision>/zones/`. A 24-digit hexadecimal prefix of
   a SHA-256 digest identifies the region. The digest includes filenames and content hashes for the catalog, schedule,
   previews, service sprites, overview drawings and spatial fragments.
4. Each map page embeds a directory of camera hints and revisions. Selecting another region needs no request to discover
   its landing scale. The initial document preloads its own catalog unless the URL selects another region. Opening the
   picker or hovering a row makes no requests for other regions.

The static page contains a working overview drawing before the modules arrive. A link to a different projection
suppresses that preview. On narrow screens the viewer gives the closer sheet a chance to arrive before laying out the
desktop overview. The fallback preview is available if startup stalls.

## Catalog and service hours

The compact `<zone>-index.json` stores names, network membership, route metadata and ordered stop sequences once. Each
projection has station coordinates and an array of route frames in the same order as the shared records.
`src/catalog.ts` joins them by array index. Preserve that order when changing the generator. Search, station details and
service lists can then work anywhere in the region without fetching offscreen map tiles.

For New York, the original catalog occupied 491,818 bytes. The compact version occupies 171,938 bytes. With gzip at
level 6 these are 92,507 and 44,424 bytes. Compressing the geographic and schematic portions separately costs 17,474 and
8,802 bytes respectively. Keeping both saves a request on a projection change. The 240,672-byte schedule compresses to
35,181 bytes and is a better candidate for a separate request.

A timed bookmark starts `<zone>-hours.json` alongside the catalog. Otherwise the viewer requests it when a service hour
is first selected. It contains the weekly timetable and both projections' short-turn frames. A canceled choice cannot
apply its schedule to a later visit. Each selected line uses a separate sanitized SVG sprite with one symbol per native
level.

## Detailed drawings

Below level 2700, or for SVGs shorter than 60,000 characters, the whole drawing is one file. These levels include the
blurred overview and small regions where extra requests cost more than they save. For other levels the projection's
`tiles[level]` entry contains a cell size in native SVG pixels, a column count and a row-major string of occupancy bits.
An empty cell has no file. The usual sizes are 768 pixels for a diagram and 1,280 for a geographic map. The compiler
increases the size for wide sheets to limit the longest axis to 40 cells.

The grid sizes balance round trips against duplicated features. In a prototype with 192 pixels of overscan around a 1440
× 828 viewport at Grand Central, 768-pixel geographic cells needed eight requests plus the base at level 11800. At 1280
pixels, four requests plus the base cost another 4 KiB with gzip. Moving to 2048 pixels still needed four cells and
added 75 KiB. In the diagram at level 4400, reducing the cell size from 1280 to 768 saved about 500 SVG elements near
the same station for 3 KiB and three extra requests. These were sizing trials before the 256-pixel feature buckets and
the limit on the number of columns. See the [browser measurements](performance.md) for final transfer sizes and timings.

The browser requests the following files in parallel, using the same versioned directory as the catalog.

| File suffix                         | Contents                                                               |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `-<projection>-<level>-base.json`   | SVG root, masks, layer boundaries, shared geography and paint order    |
| `-<projection>-<level>-<cell>.json` | Whole features whose bounds touch that cell and local shoreline detail |

Each response names its file stem. The base maps integer paint positions to SVG strings. A cell groups these records by
bounding box in 256-pixel units or by the key `coast`. These smaller boxes reduce XML and DOM work when the viewport
uses just part of a downloaded cell. A station, hit target or line that touches several cells has the same paint
position in each copy. The viewer merges records in numeric order, so an overlapping feature appears once. Bounds
include strokes and space for text halos. Borders keep entire dashed subpaths to preserve the dash phase.

The compiler treats coastline rings as paths with relative coordinates. A sequence of segments wholly inside an unseen
cell can be replaced by one segment between the same endpoints. That segment stays in the cell and leaves the next
relative coordinate unchanged. A visible cell restores the original vertices at the corresponding paint position.
Segments crossing cell boundaries always remain in the base. A ring contained in a single cell travels with that cell,
including holes. This avoids artificial clip edges in the water.

## Movement, failures and exports

At build time, `scripts/measure.mjs` renders the soft outer margin of each applicable sheet in both palettes. The
browser loads the matching `-margin.webp` or `-margin-dark.webp` and positions it behind the SVG in sheet coordinates.
This bounds the cost of the blur independently of the device pixel ratio. A missing image leaves the neutral paper color
visible. The sharp coastline, state borders, lines, labels and hit targets stay in the SVG. Only the live viewer
substitutes the prepainted margin. Downloaded SVGs keep their original filters and masks.

The browser transforms the painted surface as the pointer moves. After input settles it chooses the nearest native
scale. If the viewport still fits inside the loaded rectangle at that level, the viewer reuses the same SVG. Otherwise
it adds 192 CSS pixels on each side before converting to grid coordinates. This margin stays anchored to the loaded
drawing across successive short pans. The drawing key includes the level, visible buckets and cell IDs. A resize can
reuse unfinished reads from the previous window. Obsolete requests are canceled once the replacement has claimed shared
reads.

The viewer checks status, challenge headers, unexpected HTML, file identity and record structure. It parses the
assembled SVG as XML and sanitizes the graphics with the same element, attribute and value rules as complete sheets.
Cached strings go through that pipeline again. When replacing a window, the viewer returns control to the browser
between parsing, sanitizing, checking paint attributes and mounting the result. A new gesture can cancel obsolete work
while retaining the downloaded fragments. Only a complete drawing can replace the active one. If decoding fails, the
user can retry the same camera and selection.

A least-recently-used cache holds at most 5 MB of decoded response bytes, or 1.5 MB on the low-memory path. These are
accounting limits for the cached data. JavaScript objects, browser HTTP cache entries and rendered surfaces have
separate costs. A projection retains up to two drawings on desktop and one on low-memory devices. The region cache
retains the current and preceding region. Low-memory devices release inactive surfaces.

An export of the current view waits for the same native drawing, filters and foreground that the viewer needs. The
exporter removes hit targets and hidden elements and embeds the font. PNG, JPEG and lossless JPEG XL use that same SVG.
Full-network posters remain separate precompiled downloads.

## Release management

Run `pnpm run deploy` from the publishing checkout. After validation, `scripts/release.mjs prepare` snapshots the new
immutable directories and adds the previous published revisions and JS chunks to the upload. Only a successful Wrangler
deployment advances `.local/releases/current`. Preserve this ignored directory between releases, including when moving
the publisher to another machine. A fresh checkout has no previous release to retain. Two releases with identical
regional content share the same paths. Tabs older than one rollout may need to reload.

The static asset limits apply to the combined upload. Check the file count after staging, especially after a change to
the compiler that regenerates every region. Keep HTML revalidatable and retain the immutable policy for `/atlas/` and
`/assets/`. Do not apply the immutable policy to unversioned legacy paths or posters.

## Cloudflare delivery comparison

The 14-region build has 65 partitioned sheets. Of 19,858 possible cells, 7,259 contain features or shoreline data.
Omitting the others leaves 9,725 immutable files, including previews and line overlays, totaling 301,460,410 bytes. The
largest is 1,096,557 bytes. The entire release contains about 12,300 files including the original reference sheets and
precompiled exports. A deployment that changes all revisions could exceed the free plan's file limit while retaining the
previous release. Watch that limit as regions are added.

A temporary, authenticated Worker served five JSON files for the geographic map at Grand Central. The requests read the
base and cells 676, 677, 715 and 716 at level 11800. The same Worker served each file from a static asset binding, an
individual R2 object, or a byte range in the concatenation of the five objects. The range index held each file's offset
and length. All three paths returned the same 808,024 decoded bytes.

The benchmark used Chromium on the same connection. It disabled browser caching, sent all five requests concurrently,
read each body and parsed the JSON. Each pass rotated the order of the three methods. After a warm-up pass, ten passes
produced these times.

| Source                           | Median batch | Slowest batch | Median response start | Median compressed bytes |
| -------------------------------- | -----------: | ------------: | --------------------: | ----------------------: |
| Workers Static Assets            |        66 ms |         78 ms |                 44 ms |                 132,640 |
| R2 Standard, one object per file |       125 ms |        399 ms |                 78 ms |                 132,895 |
| R2 Standard, indexed ranges      |       122 ms |        147 ms |                 64 ms |                 133,058 |

The static path had the lowest median and maximum in this sample. It also works with the existing assets-only Worker.
The R2 range layout reduces object count but still needs five reads for these five independent ranges. Coalescing ranges
depends on the spatial order of the pack and may transfer intervening data. This test covers one location and access
pattern. It does not establish latency for every Cloudflare location.

[Cloudflare's static asset pricing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
lists unlimited free static requests. The authenticated test Worker adds an invocation that the public assets-only path
does not require. The [per-version limits](https://developers.cloudflare.com/workers/platform/limits/) are 20,000 assets
on Free and 100,000 on Paid, with a 25 MiB file limit.
[R2 Standard pricing](https://developers.cloudflare.com/r2/pricing/) includes 10 GB-month of storage and 10 million
Class B operations a month. Five uncached R2 reads per view would use that operation allowance in two million views if
the account had no other reads. Each additional million reads costs $0.36 before Worker charges. Check current limits
and pricing before changing the deployment.
