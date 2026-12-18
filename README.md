# Railmap

Railmap shows how subway, streetcar, light rail, commuter, intercity and airport trains connect across twelve U.S. metro
areas.

**[Open Railmap](https://railmap.chinay.dev/)** ·
[Report an issue](https://github.com/Chinay-Domitrix/railmap/issues/new) · [Contribute](CONTRIBUTING.md)

[![Schematic map of passenger rail across New York, New Jersey, and Connecticut with the network filters open](docs/railmap.png)](https://railmap.chinay.dev/)

## Metro areas

[Atlanta](https://railmap.chinay.dev/#z=atl) · [Boston](https://railmap.chinay.dev/#z=bos) ·
[Chicago](https://railmap.chinay.dev/#z=chi) · [Cleveland](https://railmap.chinay.dev/#z=cle) ·
[Honolulu](https://railmap.chinay.dev/#z=hon) · [Los Angeles](https://railmap.chinay.dev/#z=la) ·
[Miami](https://railmap.chinay.dev/#z=mia) · [New York](https://railmap.chinay.dev/#z=ny) ·
[Philadelphia](https://railmap.chinay.dev/#z=phl) · [San Francisco Bay Area](https://railmap.chinay.dev/#z=sf) ·
[San Juan](https://railmap.chinay.dev/#z=sju) · [Washington, DC and Baltimore](https://railmap.chinay.dev/#z=dc)

## Explore the map

- Choose a region from the map menu. Use the schematic to follow connections or the geographic view to see where trains
  run.
- Open **Appearance** to choose light or dark mode. By default, the map follows your device settings.
- Search for a station to find connections or select a line to see its stops and branches.
- Under **Rail networks**, open **All hours** to choose a day and hour in the region’s local time. The map shows stops
  with a scheduled arrival or departure in that hour. Select a line to see where those trains run. The time picker lists
  [coverage limits](docs/maintenance.md#service-hours) for each region.
- Select a shared stretch of track to see which services use it.
- Filter by network and copy the URL to share your view, including the selected station or line.
- Download an SVG, PNG, lossless JPEG XL, or lossy JPEG. **Full network** includes every service and station label.
  Geographic posters for dense networks include an enlarged city map. **Current view** keeps the zoom, visible networks,
  selection, service hours, and color scheme on screen. Full-network posters use a light background.

Railmap shows scheduled service as of each [region's data snapshot](docs/maintenance.md). Check with the operator for
live departures and service changes.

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
add a region.

## Data and credits

Each map's **About Railmap** panel links to its operator feeds and describes the area covered. The
[maintenance guide](docs/maintenance.md) lists regional sources, coverage limits and schedule dates. Shorelines and
state borders come from the U.S. Census Bureau. Newark AirTrain stops ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

## License

Railmap's source code is licensed under the [GNU Affero General Public License, version 3 only](LICENSE.md)
(`AGPL-3.0-only`) with a [non-endorsement term under section 7(d)](NOTICE.md). Third-party data and dependencies retain
their own licenses.
