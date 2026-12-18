# Railmap

Railmap is an interactive passenger rail atlas covering 14 regions in the United States, Cuba, and the Dominican
Republic. Explore connections between subways, streetcars, light rail, commuter trains, airport links, and intercity
services.

**[Open Railmap](https://railmap.chinay.dev/)** ·
[Report an issue](https://github.com/Chinay-Domitrix/railmap/issues/new) · [Contribute](CONTRIBUTING.md)

[![New York’s schematic rail map with network and service hour filters](docs/railmap.png)](https://railmap.chinay.dev/)

## Regional maps

Choose **Schematic** to follow a line through its stops and branches or **Geographic** to see where the tracks run. The
regions below follow the map menu’s order by
[average daily rail ridership](docs/maintenance.md#average-daily-rail-ridership).

| Region                            | Maps                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| New York                          | [Schematic](https://railmap.chinay.dev/#z=ny&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=ny&view=geographic)   |
| Washington, DC and Baltimore      | [Schematic](https://railmap.chinay.dev/#z=dc&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=dc&view=geographic)   |
| Boston                            | [Schematic](https://railmap.chinay.dev/#z=bos&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=bos&view=geographic) |
| Chicago                           | [Schematic](https://railmap.chinay.dev/#z=chi&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=chi&view=geographic) |
| San Francisco Bay Area            | [Schematic](https://railmap.chinay.dev/#z=sf&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=sf&view=geographic)   |
| Philadelphia                      | [Schematic](https://railmap.chinay.dev/#z=phl&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=phl&view=geographic) |
| Santo Domingo, Dominican Republic | [Schematic](https://railmap.chinay.dev/#z=do&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=do&view=geographic)   |
| Los Angeles                       | [Schematic](https://railmap.chinay.dev/#z=la&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=la&view=geographic)   |
| Atlanta                           | [Schematic](https://railmap.chinay.dev/#z=atl&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=atl&view=geographic) |
| Miami                             | [Schematic](https://railmap.chinay.dev/#z=mia&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=mia&view=geographic) |
| San Juan, Puerto Rico             | [Schematic](https://railmap.chinay.dev/#z=sju&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=sju&view=geographic) |
| Cleveland                         | [Schematic](https://railmap.chinay.dev/#z=cle&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=cle&view=geographic) |
| Cuba                              | [Schematic](https://railmap.chinay.dev/#z=cu&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=cu&view=geographic)   |
| Honolulu                          | [Schematic](https://railmap.chinay.dev/#z=hon&view=schematic) · [Geographic](https://railmap.chinay.dev/#z=hon&view=geographic) |

## Using Railmap

- Press `/` to search for a station or line.
- Select a station to see connections or a stretch of track to see which trains use it. Open a line to see its stops in
  order. **Back** returns to the station or track you selected.
- Use **Rail networks** to hide individual networks. Where schedules are available, choose a day and hour under **All
  hours** to see which stops have service at that local time.
- Copy the URL to share your zoom level, filters, and selected station or line.
- Under **Appearance**, choose light or dark mode or follow your device settings.

Railmap uses [schedule snapshots](docs/maintenance.md#service-hours). Cuba’s map includes intermittent and suspended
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
add a region.

## Data and credits

Each map's **About Railmap** panel links to its operator feeds and describes the area covered. The
[maintenance guide](docs/maintenance.md) lists regional sources, coverage limits and schedule dates. U.S. shorelines and
state borders come from the U.S. Census Bureau. Newark AirTrain stops and the Cuba and Santo Domingo map data ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The adapted Caribbean datasets are available
under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

## License

Railmap's source code is licensed under the [GNU Affero General Public License, version 3 only](LICENSE.md)
(`AGPL-3.0-only`) with a [non-endorsement term under section 7(d)](NOTICE.md). Third-party data and dependencies retain
their own licenses.
