# Contributing to Railmap

You can help by reporting a missing stop, correcting a route, improving the map's legibility, or adding a region.

## Report a problem

[Search existing issues](https://github.com/Chinay-Domitrix/railmap/issues) or
[open a new one](https://github.com/Chinay-Domitrix/railmap/issues/new). Copy the URL after you pan or zoom
to the problem. It records the view, scale, visible networks, and selected station or line.

For a service correction, name the line and neighboring stops and link to the operator's map or timetable.
For a drawing problem, include a screenshot and your browser or device. A label can fit at one zoom level
and overlap a neighboring track at the next.

## Find the right file

Start with the [local setup](README.md#run-locally). The checked-in map data is enough for most changes.

| Change | Where to start |
| --- | --- |
| Search, network filters, station details, or export controls | [src/ui.tsx](src/ui.tsx) |
| Panning, zoom, or shared links | [src/main.ts](src/main.ts) and [src/viewer.ts](src/viewer.ts) |
| Station names, track spacing, or schematic artwork | [Editing the rail map](docs/cartography.md#where-to-make-a-change) |
| Stops, service patterns, or geographic routes | [Refreshing the New York data](docs/maintenance.md#refresh-the-new-york-data) |
| Coverage beyond New York | [Adding a zone](docs/cartography.md#add-a-zone) |
| Map downloads | [Rendering and exports](docs/cartography.md#rendering-and-exports) |

## Check your changes

Run these commands from the repository root. Playwright starts a preview of the last build in `dist/`.

```sh
pnpm build
pnpm test
```

To test a running preview instead, use `RAILMAP_URL=http://localhost:4173 pnpm test`, substituting its actual URL.
For changes to the drawing, run `pnpm inspect:maps` and
[review the screenshots](docs/cartography.md#inspecting-a-build) in both views.

For Python changes, [set up the Python tools](docs/maintenance.md#python-setup) and run `pnpm run check:python`
to check the scripts with Ruff and ty.

## Send a pull request

Fork the repository, make your changes on a branch, and open a pull request against `main`. Describe what
changed and how you tested it. Before-and-after screenshots help reviewers compare visual changes at the same
scale. If you change a data generator, include the updated files under `public/zones/` and leave raw downloads
in `data/raw/` out of the commit.

The [maintainer guide](docs/maintenance.md) covers data updates, automated analysis, and publishing.
