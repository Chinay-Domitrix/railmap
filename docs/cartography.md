# Editing the rail map

A sheet is one prebuilt SVG for a zone, projection and zoom level. When a user pans, the browser changes the SVG viewBox. When zoom settles, it chooses the nearest sheet by scale ratio. A change of level happens at the geometric mean of two neighboring scales. Both sides of the switch need a visual check.

## Where to make a change

| Task | Edit | Check |
| --- | --- | --- |
| Fix a stop or service in both views | `scripts/rail.py` and the source feed | Regenerate the rail data, then the diagram. Verify station IDs and memberships. |
| Move a schematic stop or branch | `scripts/diagram.py` | Regenerate the diagram and check each approach to the junction. |
| Move a schematic shoreline | `public/zones/ny-paper.json` | Check both banks at high zoom, then check the whole island at regional zoom. |
| Improve the spelling, priority or alignment of a name | `public/zones/ny-labels.json` | Compare both projections and confirm search still finds the original name. |
| Change shared line colors or spacing | `src/line-style.ts` and the zone's `trunks` and `colors` | Inspect Secaucus, Penn, Grand Central and Jamaica at both sides of every level change. |
| Change the zoom range or framing | `scripts/generate.tsx`, `scripts/measure.mjs` and `src/main.ts` | Test Fit, home, deep links, keyboard, wheel and narrow screens. |

## From source coordinates to pixels

Geographic inputs use WGS84 longitude and latitude, in that order. The compiler projects them once using spherical Mercator. Schematic artwork uses its own grid with positive Y pointing down. The diagram compiler divides those coordinates by 1,000. Both modes then use the same camera, with scale measured in CSS pixels per world unit. The units of a schematic map have no fixed ground distance.

Station array indices link the modes and appear in bookmarked URLs. Preserve the order when editing a feed. Moving a drawn platform must leave its geographic anchor and service membership intact. The browser gets bounds for each route and actual coordinates for the stations. The full polylines and label-placement machinery stay in the build.

## Following a service

`scripts/rail.py` retains the GTFS `stop_sequence` for each trip. It resolves platform codes to the final station indices after merging hubs. The New York strip maps and sidebars read `route.stopSequences` in both projections. Each element is an ordered array of station indices. The first is the main route. Later arrays show branches and repeat the junction where a rider would change paths. The total counts unique stations.

`scripts/stop_order.py` puts opposite trips in a common direction. An edge from one stop to the next establishes their order. The compiler follows the path with the most scheduled visits, then adds the remaining branches. A local sequence wins over an express jump between the same stations. The result describes all stops in the snapshot. An individual train can skip some of them. Check the explicit tie breaks for LIRR express patterns and the Northeast Regional direction override when refreshing those feeds. The JFK circuits and Hudson–Bergen Light Rail use complete trip sequences to preserve loops and turnbacks.

`scripts/alignment.py` puts the merged platform back on its own geographic trace after simplification. `scripts/diagram.py` checks every station against each of its services. It splits the union of a service's segments at their junctions and checks that every loose end touches a served platform. A through train can declare a `continuation` with the zone boundary station and the last stop inside the zone. For example, Acela passes through Trenton. Its selected line shows an arrow there and the sidebar omits Trenton.

When a service ends on a shared trunk, split the run at its last station. Use `platform(code)` to reuse the exact position of a previously placed subway stop. The G joins the F south of Hoyt–Schermerhorn and shares the run from Bergen Street through Church Avenue. The next run belongs only to F and FX.

## Drawing a shared corridor

1. `rail-graph.ts` splits the centerline where membership changes. In a diagram, give overlapping runs identical horizontal, vertical or diagonal axes. In geographic data the graph matches sustained, consistently directed sections of nearby traces, including those stored in reverse. A single crossing is insufficient.
2. `line-style.ts` chooses the colors that fit. Same-color services of one operator share a stripe. If the full set is too wide, `trunks` maps branch IDs to representative service IDs. A still wider set falls back to operator colors. No ID is removed. The geographic map uses a larger scale to reach comparable city detail.
3. `line-order.ts` follows pairs of bands through bends until a fork determines their relative order. `corridors.ts` offsets them from the common centerline, joins consecutive curves and paints the crossing order. Pitch is the distance between stripe centers. Span includes the width of both outside edges. Multiple regional stripes retain at least 2.5 native pixels apiece plus a light separator.
4. `stroke.ts` records the same line and curve geometry in the collision grid while writing SVG commands. An interchange spans the stripes serving that station. A crossing alone never implies a transfer.

## Placing names

The build loads the shipped variable Inter font in Chromium. It measures full names, compact names and possible line breaks at each type weight. If a new string is introduced by the renderer, include it in the measurement inputs in `scripts/generate.tsx`.

`stations.ts` reserves visible symbols before requesting names, with the highest priority hubs first. Nearby identical local names are deduplicated. `labels.ts` tries the preferred side, other directions, balanced line breaks and a limited search around the marker. A thin leader connects a displaced label to its stop. The `compact` table changes only what is printed. Crowded names and markers can wait for more space, and search still reaches those stops.

`layout-grid.ts` stores occupied rectangles in 48-pixel cells. A diagonal or curve uses a sequence of small rectangles to avoid reserving all the empty space inside its bounds. Station text must clear rail ink, markers and earlier text. Water and place names get remaining space. Service badges intentionally sit on a line.

## Keeping water connected

The schematic starts with a white page. The `coast` paths fill the water, then `islands` restore land. The ocean path extends beyond the sheet so it can meet the rounded edge. Only the clipped paper group may paint water. The soft edge behind it uses a neutral rectangle with the same dimensions. Geographic mode instead uses the zone boundary and real coast polygons.

A station on the exact shoreline can be classified as water by the browser. Leave clearance on both sides of a channel. The build checks every station using the browser's SVG paths. The water regression also fills the harbor and verifies that the rivers, Sound, bays and straits can be reached without crossing land. Separate land fills guard against accidental bridges between islands.

## Inspecting a build

Run these commands from the repository root. The first command is needed only after editing diagram coordinates or refreshing the rail data.

```sh
.venv/bin/python scripts/diagram.py
pnpm build
pnpm inspect:maps
pnpm test
pnpm run check:python
```

Open the PNGs in `.local/inspection/` at 100%. The capture script reads the levels from the built New York index. It also saves detail views of Lower Manhattan, uptown, Queens, New Jersey and the schematic waterways. To compare two builds, pass a new directory each time, such as `pnpm inspect:maps .local/before` and `pnpm inspect:maps .local/after`. The screenshots are review artifacts and stay out of the Worker.

The browser tests independently measure rendered text boxes, transform nearby rails, labels and symbols into each box's coordinates, and check for painted pixels in its interior. This catches font and rotation errors without allocating a canvas the size of the largest sheet. Review the pictures as well. Measurements cannot tell whether a name looks associated with the right station.

## SVG and viewer contract

- `data-st` is the station index. `data-net` lists networks owning the element. Leaders also carry `data-label` so hiding station names removes their pointers.
- The painted tracks are immediately before `#targets`. Each transparent hit path reuses the visible geometry. `data-services` lists the IDs in one stripe and `data-corridor` lists the services across a shared run.
- `src/service.ts` draws a separate foreground for each service on its own centerline. The build puts its levels in one SVG sprite per projection. Each symbol has an ID such as `level-2700`. Keep the symbols in sheet order because `serviceLayers` reads them in one pass. The viewer fetches the sprite on selection and inserts only the visible level. Terminal names have priority over intermediate names. The frame includes the measured label margins and leaves space for the controls.
- `tests/services.spec.ts` checks the actual selected SVG stroke under each marker in Chromium, checks terminal names at every level, and verifies the G ends at its two labeled markers. Current-view exports include the selected foreground, strip hit paths and embed the font.
- The default HTML already contains the starting map and controls. Keep the no-JavaScript test when changing the page template. The deployment command runs Ruff, ty, the production build and Playwright before Wrangler can publish.

## Rendering and exports

[scripts/generate.tsx](../scripts/generate.tsx) builds the search catalog, initial HTML, and SVG sheets.
New York has eight schematic and ten geographic levels. The browser loads the closest sheet to the requested
scale. Zoom stops at the last useful scale on desktop and three quarters of that scale on mobile.
The catalog keeps stations searchable even when the current sheet has too little room for their names.

**Full network** uses files built by [scripts/downloads.mjs](../scripts/downloads.mjs). Chromium renders each
standalone SVG to PNG and JPEG. The libjxl encoder uses the original pixels for lossless JPEG XL. The build
caches all three files by the contents of the SVG and the encoder script.

**Current view** uses [src/export.ts](../src/export.ts) to clone the displayed SVG with its active layers,
selection, and optional key. It embeds Inter and removes the invisible click targets. The browser rasterizes
that vector only for a raster download. A custom JPEG XL export loads its encoder in a
[Web Worker](../src/jxl.worker.ts). The selection stays in the browser.

## Add a zone

A zone can start with geographic data alone. Use the New York entry in
[public/zones/index.json](../public/zones/index.json) as a template and the types in
[src/geo.ts](../src/geo.ts) as the file format reference.

1. Append a zone with a unique URL-safe `id`, a display `name`, a `center`, a `width` in degrees of longitude,
   and a `boundary` polygon. Optionally give small screens a `mobileCenter`. The first entry opens by default.
2. Supply `rail`, `coast`, `annotations`, and `sourceNotes` files relative to the index. Use WGS84
   longitude and latitude pairs, in that order. Each land polygon starts with an exterior ring followed by
   any holes. The viewer embeds source notes as HTML, so use locally authored markup.
3. Give each route one or more polylines and ordered `stopSequences` containing station indices. Check that
   each station's route IDs resolve and that the sequences cover every stop on the route. Keep station order
   stable across updates to preserve shared URLs.
4. Use the same geographic anchors on both sides of a zone boundary. The map softens detail outside the
   boundary. The viewer opens zones individually. Continuous navigation between zones would require shared
   station identifiers and loading adjacent map data.
5. To add a schematic, supply both `diagram` and `paper`. The diagram maps geographic station indices to
   drawn positions and gives each segment a list of services. Paper defines the shorelines, labels, colors,
   focus, and bounds. See [src/diagram.ts](../src/diagram.ts) and the
   [New York diagram generator](../scripts/diagram.py).
6. Run `pnpm build` and `pnpm test`. Open the new zone from the menu, check the zoom levels in each available
   view, and inspect the downloads. The bundled screenshot script targets New York. For another region, adapt
   the zone ID and sample coordinates in [scripts/inspect.mjs](../scripts/inspect.mjs).
