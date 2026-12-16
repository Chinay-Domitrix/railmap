# Railmap

Railmap is an interactive passenger rail map of the New York metropolitan area. It shows how nine networks
connect across New York, New Jersey, and Connecticut, from the NYC Subway and PATH to Amtrak.

**[Open Railmap](https://railmap.chinay.dev/)** · [Report an issue](https://github.com/Chinay-Domitrix/railmap/issues/new) · [Contribute](CONTRIBUTING.md)

[![Railmap in schematic view, showing the nine rail networks from Trenton to New Haven and Montauk](docs/railmap.png)](https://railmap.chinay.dev/)

## Explore the map

- Follow the G from Court Square to Church Avenue on the [schematic diagram](https://railmap.chinay.dev/#z=ny&view=schematic&line=subway-G)
  or trace its [geographic route](https://railmap.chinay.dev/#z=ny&view=geographic&line=subway-G) through Queens and Brooklyn.
- Select a station to see connections, or click a shared stretch of track to see which services use it.
- Filter by network and copy the URL to share your view, including the selected station or line.
- Download the full network or just the area on screen as SVG, PNG, lossless JPEG XL, or lossy JPEG.

Railmap uses a snapshot of scheduled service. Check with the operator for departures and temporary service changes.

## Run locally

You'll need Node.js 24 or later and [pnpm](https://pnpm.io/installation). Use the pnpm version pinned in
[package.json](package.json). The repository includes the map data.

```sh
git clone https://github.com/Chinay-Domitrix/railmap.git
cd railmap
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

The build uses Chromium to measure labels and render downloads. Open the local URL printed by Vite.
Restart `pnpm dev` after edits to rebuild the maps.

## Contributing

Map corrections, new regions, and code contributions are welcome. If you spot a map error, please include
the URL of the affected view in your [issue](https://github.com/Chinay-Domitrix/railmap/issues).

See the [contributing guide](CONTRIBUTING.md) for development and testing, or the
[cartography guide](docs/cartography.md) to learn how Railmap draws shared tracks and places station labels.

## Data and credits

Railmap uses transit feeds from the MTA, NJ Transit, Amtrak, PATH, and 511NY, and shoreline data from the
U.S. Census Bureau. Newark AirTrain stops © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
See [New York data sources and coverage](docs/maintenance.md#new-york-data-sources-and-coverage) for details.

## License

Railmap's source code does not yet have a license.
