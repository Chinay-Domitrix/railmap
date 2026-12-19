# Railmap

Railmap is an interactive atlas of North American passenger rail. Its schematic and geographic maps show where trains
run, which services share tracks, and where passengers can transfer.

**[Open Railmap](https://railmap.chinay.dev/)** ·
[Report an issue](https://github.com/Chinay-Domitrix/railmap/issues/new) · [Contribute](CONTRIBUTING.md)

[![The Tri-State Area schematic rail map with network and service hour filters](docs/railmap.png)](https://railmap.chinay.dev/)

## Regional maps

The project aims to map passenger rail across North America. The 14 regions currently available are listed by
[average daily rail ridership](docs/maintenance.md#average-daily-rail-ridership), in the same order as the map menu.

| Region                           | Maps                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Tri-State Area (New York)        | [Schematic](https://railmap.chinay.dev/map/ny/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/ny/#view=geographic)   |
| DMV & Baltimore (Washington, DC) | [Schematic](https://railmap.chinay.dev/map/dc/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/dc/#view=geographic)   |
| Greater Boston                   | [Schematic](https://railmap.chinay.dev/map/bos/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/bos/#view=geographic) |
| Chicagoland                      | [Schematic](https://railmap.chinay.dev/map/chi/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/chi/#view=geographic) |
| Bay Area (San Francisco)         | [Schematic](https://railmap.chinay.dev/map/sf/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/sf/#view=geographic)   |
| Delaware Valley (Philadelphia)   | [Schematic](https://railmap.chinay.dev/map/phl/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/phl/#view=geographic) |
| Gran Santo Domingo               | [Schematic](https://railmap.chinay.dev/map/do/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/do/#view=geographic)   |
| SoCal (Los Angeles)              | [Schematic](https://railmap.chinay.dev/map/la/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/la/#view=geographic)   |
| Metro Atlanta                    | [Schematic](https://railmap.chinay.dev/map/atl/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/atl/#view=geographic) |
| South Florida (Miami)            | [Schematic](https://railmap.chinay.dev/map/mia/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/mia/#view=geographic) |
| Área Metro (San Juan)            | [Schematic](https://railmap.chinay.dev/map/sju/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/sju/#view=geographic) |
| Greater Cleveland                | [Schematic](https://railmap.chinay.dev/map/cle/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/cle/#view=geographic) |
| Havana and the national network  | [Schematic](https://railmap.chinay.dev/map/cu/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/cu/#view=geographic)   |
| Oʻahu (Honolulu)                 | [Schematic](https://railmap.chinay.dev/map/hon/#view=schematic) · [Geographic](https://railmap.chinay.dev/map/hon/#view=geographic) |

## Using Railmap

- Choose a map on the home page, or search by region, city, or network. Select **Geographic** to follow the tracks on a
  geographic map.
- On a map, press `/` to search for a station or line. Select the Railmap logo to return to the directory.
- Tap a station or line to see its details. Double-tap anywhere on the map to zoom in without changing your selection.
  For one-finger zoom, hold the second tap and drag down to zoom in or up to zoom out.
- To clear filters and restore the starting view, open the region menu and choose **Reset map and filters**.
- Select a station to see connections or a stretch of track to see which trains use it. Open a line to see its stops in
  order. **Back** returns to the station or track you selected.
- Use **Rail networks** to hide individual networks. Where schedules are available, choose a day and hour under **All
  hours** to see which stops have service at that local time.
- Copy the URL to share your zoom level, filters, and selected station or line.
- Under **Appearance**, choose light or dark mode or follow your device settings.

Railmap uses [schedule snapshots](docs/maintenance.md#service-hours). Some maps include intermittent or suspended
services. Check with the operator for live departures and disruptions.

### Downloads

**Export map** offers SVG, PNG, lossless JPEG XL, and lossy JPEG. Choose **Current view** to keep the zoom, filters,
selection, and color scheme on screen. **Full network** includes all services and station labels on a light background.
Some geographic maps include an enlarged view of the city center.

## Run locally

Railmap requires Node.js 26.15.1 or later and the version of [pnpm](https://pnpm.io/installation) pinned in
[package.json](package.json). The repository includes the map data.

```sh
git clone https://github.com/Chinay-Domitrix/railmap.git
cd railmap
```

If you use [nvm](https://github.com/nvm-sh/nvm), run `nvm install` in the repository to install and select the latest
LTS release specified by [`.nvmrc`](.nvmrc). Use `nvm use` in subsequent shells.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

The build uses Chromium to measure labels and render downloads. Open the local URL printed by Vite. Restart `pnpm dev`
after edits to rebuild the maps.

## Contributing

Map corrections, new regions, and code contributions are welcome. The [contributing guide](CONTRIBUTING.md) covers bug
reports, development, and testing. The [cartography guide](docs/cartography.md) explains how to edit an existing map or
add a region. The [delivery guide](docs/delivery.md) covers how the viewer loads and caches detailed maps.

## Data and credits

Each map's **About Railmap** panel links to its operator feeds and describes the area covered. The
[maintenance guide](docs/maintenance.md) lists regional sources, coverage limits and schedule dates. The Census Bureau
provides shoreline and state boundary data. Newark AirTrain stops and the datasets for Havana and Santo Domingo ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The adapted Caribbean datasets are available
under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

## License

Railmap's source code is licensed under the [GNU Affero General Public License, version 3 only](LICENSE.md)
(`AGPL-3.0-only`) with a [non-endorsement term under section 7(d)](NOTICE.md). Third-party data and dependencies retain
their own licenses.
