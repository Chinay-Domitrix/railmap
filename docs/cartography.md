# Editing the rail map

A **zone** is a region with its own stations, services, and map boundary. Each zone has a geographic map and can also
have a schematic diagram. Both views share the same station and service IDs. The build draws a separate SVG, called a
**sheet**, for each view and level of detail.

## Where to make a change

The table uses New York as an example. Washington has a [corridor plan](#washington-corridor-plan). The
[zone index](../public/zones/index.json) lists each region's inputs.

| Change                                 | Edit                                                                                                                             | Verify                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Stops and services                     | [Rail importer](../scripts/rail.py) and [stop ordering](../scripts/stop_order.py)                                                | The station lists and route shapes agree in both views.                               |
| Schematic routes and platforms         | [Diagram generator](../scripts/diagram.py)                                                                                       | Each platform lies on every service that calls there.                                 |
| Shorelines                             | [Schematic artwork](../public/zones/ny-paper.json) or [geographic data generator](../scripts/coast.py)                           | Stations and waterways remain on the correct side of each boundary.                   |
| Display names, priority, and alignment | [Annotations](../public/zones/ny-labels.json)                                                                                    | A station is searchable by its full name even when the label uses an abbreviation.    |
| Route colors and spacing               | [Line styles](../src/line-style.ts) and the zone's `trunks` and `colors`                                                         | Follow each service through a merge, a bend, and a fork at different scales.          |
| Framing and zoom                       | [Sheet generation](../scripts/generate.tsx), [bounds measurement](../scripts/measure.mjs), and [camera controls](../src/main.ts) | Check the full network, a selected line, and a saved view on narrow and wide screens. |

## Coordinates and station IDs

Geographic coordinates are WGS84 pairs in `[longitude, latitude]` order. The build projects them with spherical
Mercator. The schematic uses a separate grid with positive Y pointing down. The renderer divides diagram coordinates by
1,000 to get camera units. Distances on the diagram have no fixed geographic scale.

A station's index in `rail.stations` identifies it in the diagram, route lists, and shared URLs. Preserve the indices of
existing stations when updating data. To move a station on the diagram, edit its schematic coordinates. Its geographic
position and the services that call there are independent of that placement.

On the Manhattan grid, anchor the avenues and cross streets before interpolating local stops. A shared row keeps
parallel services level even when they make different numbers of stops. Place a terminal between its connecting lines
and leave clearance for the widest corridor. The diagram generator uses the same terminal coordinates for every
approach. Check both the order of stops along each run and the island that contains each station. A marker can touch the
correct route and still be on the wrong bank.

## Stops, branches, and terminals

The rail importer reads each trip's `stop_sequence` from the General Transit Feed Specification (GTFS) feed. After
merging platforms into stations, it translates the stop codes into station indices.
[Stop ordering](../scripts/stop_order.py) puts trips in a common direction and uses scheduled visits to choose a main
sequence. It then adds branches until every served station appears. An individual trip may skip stops.

Both views read `route.stopSequences`. For a main line through stations 0, 1, 2, and 3 with a branch from station 1 to
station 4, the route contains the following sequences.

```json
{
  "stopSequences": [
    [0, 1, 2, 3],
    [1, 4]
  ]
}
```

The repeated index connects the branch to the main line. The route has five unique stations. The
[service renderer](../src/service.ts) marks 0, 3, and 4 as terminals. Station 1 is a junction.

[Geographic alignment](../scripts/alignment.py) inserts station coordinates into the simplified route paths. The diagram
generator checks each service separately. Every station it serves must lie on its path, and every open end must meet a
served station or an entry in `route.continuations`. Each entry pairs a `boundary` station with the last in-zone
passenger `stop`. When they are the same, the selected line extends a short distance past the station marker to an
arrow. When the train skips the boundary station, the arrow sits at the end of the track and the station stays out of
the stop list. Real termini keep their terminal rings.

For New York, check the complete Amtrak trip before clipping it to the region. An intermediate call at Trenton,
Poughkeepsie or New Haven indicates through service. Record skipped boundaries separately because they have no entry in
the timetable. A commuter train terminating at the same platform does not inherit the intercity arrow.

## Washington corridor plan

The [Washington compiler](../scripts/washington.py) reads three files in [data/dc](../data/dc).

1. [stations.csv](../data/dc/stations.csv) assigns each stop a code, a geographic source, schematic coordinates, a
   preferred label side, and a name. Use `feed:stop_id` for GTFS platforms or `@longitude:latitude` for surveyed points
   outside the feeds. Row order determines station IDs. Append new stations to preserve bookmarked indices.
2. Each [corridor](../data/dc/corridors.json) pairs a `feed:shape_id` or an explicit polyline with a schematic path.
   Station codes anchor both views. Coordinate pairs such as `740,450` bend the schematic between stops. The importer
   clips each shape between successive platforms and joins it to the station anchor. Services on that corridor share the
   resulting path.
3. Each [service](../data/dc/services.json) lists its main run followed by any branches. Each run is a space-separated
   list of corridors. A leading minus reverses travel on that corridor. The last station on one corridor must match the
   first on the next. Use `calls` for express stop lists and `exits` for pairs of boundary and last-served station
   codes. For example, `["CLP", "CLP"]` marks a call at Culpeper on the way out of the region. Acela's `["PRV", "BAL"]`
   marks a train that stops in Baltimore and runs through Perryville.

Edit the [schematic shoreline](../public/zones/dc-paper.json) and
[label priorities and search aliases](../public/zones/dc-labels.json) directly.
[Refresh the Washington data](maintenance.md#refresh-the-washington-data) after editing the plan.

## Drawing a shared corridor

Draw the shared portion once with all its service IDs. Split it wherever a service joins, branches off, or terminates.
If two services run together from A to B and only one continues to C, assign both services to A–B and only the
continuing service to B–C. Reuse the same coordinates at B. In the New York diagram, `platform(code)` returns the
coordinates of a subway platform that has already been placed.

The build turns these paths into the stripes on the map in four steps.

1. [Build the graph](../src/rail-graph.ts). Schematic paths share a centerline when they overlap on the same horizontal,
   vertical, or 45-degree diagonal axis. Geographic paths must stay close with matching headings over a distance. The
   graph handles paths recorded in reverse. When two geographic traces have the same endpoints, the compiler also checks
   that each follows the other's bends within one sampling step (about 38 metres in New York). This keeps branches that
   split and rejoin on separate tracks. If a fork is recorded twice within one step, a redundant shortcut can be removed
   only when the other two sides already carry every service on it. A crossing alone creates no transfer. When a train
   reverses at a shared terminal, the matcher treats the two legs independently so that the inbound and outbound traces
   can follow the same approach without creating an extra fork.
2. [Group services by color](../src/line-style.ts). Services in the same network with the same display color share a
   stripe. At intermediate scales, the renderer can group routes by the families defined in `trunks`, then by network.
   In the widest views, a corridor that exceeds the three-stripe budget goes directly to network colors. This keeps
   adjacent approaches consistent when several families converge alongside another operator. Geographic sheets budget
   stripes per operator so that a short overlap with another network can keep the original stripes visible. Every stripe
   retains all its service IDs for selection. The New York importer preserves the GTFS colors of subway and PATH
   services. PATH assigns the same color to the direct and via-Hoboken Journal Square services, which share a stripe
   where they use the same track.
3. [Order the stripes](../src/line-order.ts). The renderer follows pairs of services through bends to their next split.
   The directions they take there determine which side of the corridor each occupies. Both maps start with the widest
   run and carry its order across the junction with the most continuing stripes. This keeps a short connector between
   two busy sections from acquiring conflicting orders.
4. [Draw parallel paths](../src/corridors.ts). The pitch measures the distance between stripe centers. The span measures
   the full width across their outer edges. On surveyed paths, all stripes start turning at the same cross-section, with
   a shorter curve on the inside of the bend. A joining branch follows the tangent of the shared section. When parallel
   stripes merge into a single stripe, the matching color continues through the bend. If no color matches, a middle
   stripe continues. The other stripes taper under it. Measure the taper from the point where the curves meet, since an
   offset curve can start turning well before the junction on the centerline. Station markers span the stripes serving
   the stop. [Stroke geometry](../src/stroke.ts) also reserves space for the tracks during label placement.

## Placing names

[Font measurement](../scripts/measure-font.ts) runs in Chromium during the build. It measures Inter at each weight used
by the map, including the text on either side of a possible line break. Include any new display strings in the
measurement inputs in [the sheet generator](../scripts/generate.tsx).

[Station layout](../src/stations.ts) reserves space for markers first, then places names in priority order. The zone's
`major` list sets the priority of prominent stations. Use `align` to suggest a side and `compact` to supply a shorter
label. These settings leave the underlying station record intact.

At subway detail levels, a local service with exactly two stops reserves its endpoint symbols ahead of other local
platforms. Those symbols draw beneath larger interchanges so a rotated hub can mask the part it actually covers. The
print layout places every station independently.

[Label placement](../src/labels.ts) tries several positions and line breaks. A leader connects a displaced name to its
marker. The [collision grid](../src/layout-grid.ts) indexes occupied rectangles in 48-pixel cells. A series of short
rectangles follows each curve or diagonal, leaving nearby space available for text. Place and water names use the space
left after station labels. Stations omitted at a given scale remain searchable.

## Finding stations and lines

The [search index](../src/search.ts) includes hidden layers but respects the selected service hour. Keep alternate
station names in the zone's `aliases` and use `labels` for printed names. The index normalizes punctuation, ordinals,
and common street suffixes. It ranks exact matches ahead of prefixes, whole word starts, and substrings. A station
result carries its catalog index and a line result carries its route ID. The [Base UI combobox](../src/ui.tsx) manages
keyboard navigation, dismissal, and focus. Check duplicate station names using the operator and subway service codes
announced for each result.

## Shorelines and boundaries

The [geographic renderer](../src/map.ts) draws land polygons over water. The first ring of each polygon is its exterior
and subsequent rings cut holes. The same zone outline clips the sharp map and masks the muted surround. The mask fades
to the neutral background within the narrowest sheet margin. Keep the mask and its filter output in sheet coordinates.
At minimum zoom the viewport can extend past all four edges, exposing any unmasked land or water in the source data.

The [schematic renderer](../src/diagram.ts) draws water from the paper's `coast` paths, then fills the `islands` paths
with land. The paper clips both layers to a common outline. A separate rectangle supplies the soft edge around the
diagram.

Leave space between station centers and the shoreline. The build checks station coordinates against the filled paths.
The [layout tests](../tests/layout.spec.ts) use flood fills to check connectivity between waterways and separation
between land masses. Update the sample points when moving a shoreline across one.

## State borders

Geographic zones can specify a `borders` file in the [zone index](../public/zones/index.json). Run
`uv run --locked python scripts/borders.py` after changing a zone boundary or refreshing the national TIGER/Line county
archive. The [compiler](../scripts/borders.py) dissolves counties by state or district, then intersects the outlines in
pairs. It keeps shared lines through water, including the Hudson, the Potomac and Long Island Sound.

Draw the schematic equivalent as open polylines in the paper's `borders` array. Use the same coordinates as the stations
and shorelines. Meet at a common vertex where three jurisdictions touch. Extend lines that leave the map past the paper
edge so the rounded clip trims them. A boundary that ends offshore can stop inside the map. The
[jurisdiction test](../tests/test_borders.py) checks that each side contains the same stations in both views.

Both renderers draw a single dash-dot path below the rails and labels. The [stroke and key](../src/borders.ts) use sheet
pixels, so zooming to a new level preserves the dash spacing without recomputing borders in the browser.

## Inspecting a build

For changes to the New York diagram generator or rail catalog, [set up uv](maintenance.md#python-setup) and run
`uv run --locked python scripts/diagram.py` to regenerate the schematic. Then run the following from the repository
root.

```sh
pnpm build
pnpm inspect:maps
pnpm test
```

Open the PNGs in `.local/inspection/` at 100%. The [capture script](../scripts/inspect.mjs) reads the levels from the
New York catalog and captures each level at its native scale, with additional detail views. To compare revisions, give
each run its own directory, such as `pnpm inspect:maps .local/before` and `pnpm inspect:maps .local/after`.

The browser tests check rendered text against nearby tracks, markers, and other labels. They also check that each
selected service reaches its stations and displays its terminal names. In the viewer, follow the route at several scales
and check that each name is easy to associate with the right marker.

## SVG and viewer contract

During a gesture the [viewer](../src/viewer.ts) translates and scales the HTML layer that holds the map. The viewport
clips the result. The active layer keeps its transform compositing hint between gestures so a new drag can reuse the
painted map. Each move uses the last native `viewBox` as its origin. A pinch stays active until the last pointer is
released or canceled, even when touch events arrive slowly.

Geographic sheets start a low-priority preload for the current theme's margin alongside the drawing. If the CSS
background arrives after the first paint, WebKit can repaint the whole moving layer during the first drag. The preload
hint is shared across windows at the same level. The SVG can still appear if the image is slow or missing. The compass
uses an outlined arrow and a text shadow so panning beneath it requires no CSS filter.

After release, or after the last wheel or keyboard input, the viewer starts its idle timer on the next animation frame.
The delay is twice the measured frame time, bounded to 64–200 ms. A drag or pinch reserves at least 150 ms from release
for another press. Further movement cancels the redraw. A pan within the loaded window can retain its translation at
native resolution. Zooming or leaving that window updates the `viewBox` and clears the transform. Current-view exports
always commit the camera to the SVG before cloning it. Moving a pin alone leaves the service and label filters
untouched.

The viewer chooses the closest sheet by scale ratio. It switches sheets at the geometric mean of adjacent scales. Check
both sides of a transition when changing the levels or label priorities.

Set `streetDetail` in the zone registry when closely spaced streetcar stops need more room. This adds one schematic
level and two geographic levels. Check both directions of any one-way pairs. The service tests check the last level of
each projection against the hourly timetable, including short turns.

Fit frames the measured outline, routes, symbols, and lettering between the controls. Both projections allow further
zooming out. At the minimum, the viewer centers the zone and uses 55% of the scale that fits its bounds within a
20-pixel viewport inset. Rotating the screen preserves a fitted or minimum view.

The HTML includes the first schematic and enough measurements to choose each zone's opening scale. Pressing a city in
the picker starts three parallel requests for its catalog, SVG and WebP preview. A click commits the selection and
starts parsing the SVG. Canceling the press aborts the drawing request. Keyboard activation starts all three requests
together. Opening the menu or hovering over an entry leaves the other zones unloaded.

Geographic sheets encode coastlines in tenths of a pixel. The compiler rounds each projected vertex once and stores the
integer offset from its predecessor. The SVG scales these paths by 0.1, preserving the shoreline coordinates across zoom
levels without a client-side decoder.

The build renders each preview from its corresponding SVG. The image covers the diagram or the geographic landing area.
Its center and size are in world units, so the viewer can place it before the catalog arrives. A bitmap has no hit
targets. Search, filters and exports become available when the viewer has both the catalog and the validated SVG. If the
preview fails, the map can still open. If the catalog or SVG fails, the previous city remains available.

After a view opens, the viewer prepares the other projection of the current zone with the same filters and selection. A
click during preparation shares the download. An unfiltered mode switch can show a preview while the drawing loads.
Filtered maps, station pins and highlighted services skip the preview because it would show the wrong selection.

When the primary pointer is coarse or `navigator.deviceMemory` reports at most 4 GiB, the viewer skips speculative
preparation, keeps one native scale and releases the old projection on a switch. This avoids painting a second map
behind the visible sheet while a touch gesture starts.

Otherwise each projection keeps two native scales and one service sprite. Only one scale per projection is mounted. The
opaque foreground map covers the prepared maps, so the browser can reuse their layout and painted layers. SVG fragment
identifiers resolve across the entire document. Each additional drawing therefore needs its own mask, filter and clip
path IDs. Only the active drawing exposes the hit targets, pin and selection. Visiting a third zone releases the unused
zone's drawings and catalog.

| SVG element or attribute | Purpose                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `data-st`                | Identifies a station by its index in the zone catalog.                                        |
| `data-net`               | Lists the networks that control the element's visibility.                                     |
| `data-label`             | Hides a leader when the viewer hides station names.                                           |
| `#targets`               | Contains transparent click targets. The group immediately before it holds the visible tracks. |
| `data-services`          | Lists the services represented by one stripe.                                                 |
| `data-corridor`          | Lists all services on a shared section of track.                                              |

Every downloaded sheet and service sprite passes through the [SVG sanitizer](../src/map-svg.ts) before the viewer caches
it. The catalog records a SHA-256 digest of each compiled sheet. On an exact match, the viewer parses the root
attributes separately and passes the body directly to the
[HTML Sanitizer API](https://html.spec.whatwg.org/#html-sanitization) in a detached SVG. This avoids building and
serializing a second copy of the entire tree. Service sprites, changed files and sheets without a verifiable digest go
through the full XML parser first so truncated input is rejected. Browsers without `Sanitizer` or safe `setHTML()` load
DOMPurify on demand.

Both paths share the same element and attribute lists. A second check restricts IDs, paint values, and references to the
map's own filters, mask, and clip path. Emit geometry directly because the native safe parser removes SVG `use`
elements. The viewer and current-view exports reuse the checked nodes. When extending the drawing vocabulary, test both
paths with a sheet, a service overlay, and an SVG download.

Each service has one SVG sprite per view. The build writes a `level-<scale>` symbol for each sheet in catalog order. The
viewer checks that all levels exist and clones the current symbol's contents into the map. Each symbol uses the
service's own centerline and label layout. The catalog stores the label margins used to fit the line around the map
controls.

## Region directory

The [directory](../scripts/directory.tsx) at `/` links to `/map/<id>/` for each region. The build reads station and
network counts from the same catalogs as the viewer. Each card links to a working map even without the
[directory script](../src/directory.ts). The script filters the existing links and selects previews for the chosen
projection and appearance.

Map links identify the region in the path and store the view in the fragment, as in `/map/dc/#view=geographic`. Older
bookmarks can specify a region with `#z=dc` on the directory or a map page. That value takes precedence over the path.
Opening the bookmark moves the region into the path and replaces the current history entry.

Use the local name for each region in the [zone index](../public/zones/index.json). When that name leaves the city
unclear, set `anchorCity` to show it alongside the name in the directory and map picker. Both labels are searchable.
Keep the region ID stable so existing links still work. Add former names to the search aliases in
[regions.json](../scripts/regions.json) if neither label includes them.

The [preview builder](../scripts/measure.mjs) crops a sheet around its focus and hides labels at card size. Use
[regions.json](../scripts/regions.json) to add search aliases or override a crop. `schematic` uses diagram coordinates,
`geographic` uses longitude and latitude, and `level` selects a native schematic sheet. A new region needs no overrides
to appear in the directory.

## Rendering and exports

[The build](../scripts/build.mjs) inlines the compiled stylesheet, and [sheet generation](../scripts/generate.tsx)
embeds each region’s initial map and controls in its own HTML page. The browser preloads the same font for the header
and map. It paints the header first, then lays out the drawing and its controls together. The viewer loads the controls
and the selected catalog in parallel. The catalog includes station coordinates and route bounds so the browser can frame
a selection without loading the source polylines.

The browser keeps the URL fragment local. Before the first paint, [the page](../index.html) compares `z` and `view` with
the embedded zone and projection. Matching links can show the overview before the controls load. A phone opens on a
closer sheet and briefly defers the desktop overview. For other links, the page hides the preview until the controls
mount. The viewer detaches the old drawing before it requests the linked sheet, so a slow download cannot show a
schematic under geographic controls or a map of another city. The [delivery guide](delivery.md) explains how the
compiler partitions a finished map and how the viewer restores layer order across cell boundaries.

### Full network

The [poster builder](../scripts/poster.ts) lays out each map at its native output size. The catalog records the final
width and height, including the key, in `posterSize`. SVG, PNG, JPEG XL, and JPEG share the same layout. The browser
downloads the finished file without running the layout or encoder.

The schematic fits on one panel. The geographic map can pair a regional panel with a city enlargement. The optional
`posterScale` sets pixels per degree of longitude on the regional panel. Washington uses a larger scale to accommodate
the closely spaced Baltimore stations outside its downtown DC enlargement. Set the optional `detail` field in the
[zone index](../public/zones/index.json) to configure its title (`name`), center in longitude and latitude, Mercator
`scale` in pixels per degree of longitude, and `width` and `height` in pixels. The dashed rectangle on the regional
panel marks the stations assigned to the enlargement. Each station appears once. Both panels draw the routes and have
their own scale bars. A 40-pixel margin inside the enlargement leaves room for symbols near its edge.

On shared track, each service gets its own stripe, even when colors match. The corridor widens by one stripe and a
1.25-pixel gap for each additional service. To separate coincident platforms, the [station renderer](../src/stations.ts)
searches up to 64 pixels from the anchor for space on a serving line. The [label layout](../src/labels.ts) reserves all
the markers and track strokes first. If a name cannot fit, the next pass gives it priority. The build fails if a marker
has no position or names remain unplaced after 32 passes. Increase the panel scale or adjust its bounds and inspect the
result at native size. The [layout tests](../tests/layout.spec.ts) also check the rendered SVG against the station and
service inventories in Chromium.

The [download builder](../scripts/downloads.mjs) renders the SVG once in Chromium. It saves PNG and JPEG from the canvas
and transfers the original pixels to Node in compressed blocks of 128 rows. This keeps the transfer below JavaScript's
string size limit. libjxl encodes those pixels losslessly. The local cache key covers the SVG, download script,
[encoder binding](../src/jxl.ts), and WebAssembly binary.

### Current view

The [browser exporter](../src/export.ts) waits for the settled camera and all visible fragments before cloning the SVG,
including the selected service and optional key. It retains the detail level of the current zoom, embeds Inter, and
removes hidden layers and click targets. Raster formats are encoded on demand. Only a current-view JPEG XL export loads
the [Web Worker](../src/jxl.worker.ts) and the [same encoder](../vendor/libjxl/README.md) used for the posters.

## Add a zone

Use an existing entry in [the zone index](../public/zones/index.json) as a template. The [zone types](../src/geo.ts)
define the required fields and coordinate formats.

1. Append an entry with a unique URL-safe `id`, display `name`, local time abbreviation `localTime`, `center`, `width`
   in degrees of longitude, and `boundary` polygon. Use `mobileCenter` for an optional starting point on small screens.
   Set `averageDailyRidership` using the
   [same reference year as the other zones](maintenance.md#average-daily-rail-ridership). The directory and map menu
   sort by this value. Index order breaks ties. The first entry resolves older bookmarks that omit a zone.
2. Provide `rail`, `coast`, `annotations`, and `sourceNotes` files relative to the index. The viewer embeds the source
   notes as HTML. Use trusted markup and include attribution and coverage limits. Set `openStreetMap` to `true` for
   regions based on OpenStreetMap. The credit stays visible on the map and in downloads, even with the key hidden.
3. Give each route one or more polylines and ordered `stopSequences`. Verify that all station route IDs resolve and the
   sequences cover all served stations. Use consistent geographic coordinates for services that cross zone boundaries.
   Each zone loads independently.
4. To add a schematic, provide both `diagram` and `paper`. The diagram assigns positions to station indices and lists
   the services on each segment. Paper defines shorelines, labels, colors, focus, and bounds. See the
   [schematic types](../src/diagram.ts) and [New York generator](../scripts/diagram.py).
5. Run `pnpm build` and `pnpm test`. Select the zone in the viewer and inspect its available views and downloads. To
   capture another region with [the inspection script](../scripts/inspect.mjs), adapt the zone ID and sample coordinates
   to the region.
