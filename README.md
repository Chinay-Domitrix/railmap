# Railmap

Railmap is an interactive map of passenger rail in the New York metropolitan area. It shows where subway,
light rail, commuter rail, intercity, and airport services connect.

**[Open Railmap](https://railmap.chinay.dev/)** · [Report an issue](https://github.com/Chinay-Domitrix/railmap/issues/new) · [Contribute](CONTRIBUTING.md)

[![Schematic map of passenger rail across New York, New Jersey, and Connecticut with the network filters open](docs/railmap.png)](https://railmap.chinay.dev/)

## Explore the map

- See how lines connect in the [schematic view](https://railmap.chinay.dev/#z=ny&view=schematic)
  and where they run in the [geographic view](https://railmap.chinay.dev/#z=ny&view=geographic).
- Search for a station to find connections or select a line to see its stops and branches.
- Select a shared stretch of track to see which services use it.
- Filter by network and copy the URL to share your view, including the selected station or line.
- Download an SVG, PNG, lossless JPEG XL, or lossy JPEG. **Full network** includes every service and
  station label. The geographic map pairs a regional overview with an enlarged city map.
  **Current view** keeps the zoom, visible networks, and selection on screen.

Railmap shows scheduled service as of the [latest data snapshot](docs/maintenance.md#new-york-data-sources-and-coverage).
Check with the operator for live departures and service changes.

## Run locally

Railmap requires Node.js 26.15.0 or later and the version of
[pnpm](https://pnpm.io/installation) pinned in [package.json](package.json). The repository
includes the map data.

```sh
git clone https://github.com/Chinay-Domitrix/railmap.git
cd railmap
```

If you use [nvm](https://github.com/nvm-sh/nvm), run `nvm install` in the repository to install
and select the latest LTS release specified by [`.nvmrc`](.nvmrc). Use `nvm use` in subsequent shells.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

The build uses Chromium to measure labels and render downloads. Open the local URL printed by Vite.
Restart `pnpm dev` after edits to rebuild the maps.

## Contributing

Map corrections, new regions, and code contributions are welcome. The [contributing guide](CONTRIBUTING.md)
covers bug reports, development, and testing. The [cartography guide](docs/cartography.md) explains how
to edit an existing map or add a region.

## Data and credits

Railmap uses transit feeds from the MTA, NJ Transit, Amtrak, PATH, and 511NY, and shoreline data from the
U.S. Census Bureau. Newark AirTrain stops © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
See [New York data sources and coverage](docs/maintenance.md#new-york-data-sources-and-coverage) for details.

## License

Railmap's source code is licensed under the [GNU Affero General Public License, version 3 only](LICENSE.md)
(`AGPL-3.0-only`) with a [non-endorsement term under section 7(d)](NOTICE.md).
Third-party data and dependencies retain their own licenses.
