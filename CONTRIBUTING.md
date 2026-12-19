# Contributing to Railmap

You can report a problem without setting up a development environment. To work on the map or the viewer, start with the
[local setup](README.md#run-locally).

## Report a problem

[Search existing issues](https://github.com/Chinay-Domitrix/railmap/issues) or
[open a new one](https://github.com/Chinay-Domitrix/railmap/issues/new). Describe what you expected and what you saw.
For a map issue, copy the URL from your browser so others can open the same view.

- **Service or station data** — Identify the affected service and link to the operator's map or timetable.
- **Map layout or controls** — Include a screenshot, your browser, and the steps to reproduce the problem.
- **Build or export failures** — Include the command or export settings and the error message.

## Find the right file

| Change                                                       | Where to start                                                                                                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Search, network filters, station details, or export controls | [src/ui.tsx](src/ui.tsx)                                                                                                                        |
| Panning, zoom, or shared links                               | [src/main.ts](src/main.ts) and [src/viewer.ts](src/viewer.ts)                                                                                   |
| Station names, track spacing, or schematic artwork           | [Editing the rail map](docs/cartography.md#where-to-make-a-change)                                                                              |
| Stops, service patterns, or geographic routes                | Refresh the data for [New York](docs/maintenance.md#refresh-the-new-york-data) or [Washington](docs/maintenance.md#refresh-the-washington-data) |
| New region                                                   | [Adding a zone](docs/cartography.md#add-a-zone)                                                                                                 |
| Map downloads                                                | [Rendering and exports](docs/cartography.md#rendering-and-exports)                                                                              |

## Check your changes

After [setting up uv](docs/maintenance.md#python-setup), run `pnpm format` to format Python with Ruff and web code,
configuration and documentation with Prettier. Both use a 120-character line width. The command skips map data,
generated snapshots and vendored files.

Run these commands from the repository root. Playwright starts a preview of the last build in `dist/`.

```sh
pnpm build
pnpm test
```

To test a running preview instead, use `RAILMAP_URL=http://localhost:4173 pnpm test`, substituting its actual URL. For
changes to the drawing, run `pnpm inspect:maps` and [review the screenshots](docs/cartography.md#inspecting-a-build) in
both views.

For changes to panning, zooming or hit testing, run the browser checks against the same build.

```sh
pnpm exec playwright install chromium firefox webkit
pnpm run test:engines
```

Chromium and Firefox exercise desktop mouse capture and wheel zoom. WebKit uses the iPhone 16 Pro viewport and pixel
density. Playwright simulates the touch drag with pointer events and sends a touchscreen tap to the zoom button. The
WebKit report shows the first movement, the slowest movement across both drags, and the frame after each release. Frame
intervals depend on the host. Confirm scrolling and touch responsiveness on physical devices. Set `RAILMAP_URL` to check
a running preview or add `--project=desktop-gecko` to run just Firefox.

For Python changes, [set up uv](docs/maintenance.md#python-setup) and run `pnpm run check:python`. This runs Ruff and ty
with the versions in [uv.lock](uv.lock). Commit dependency changes in [pyproject.toml](pyproject.toml) together with the
updated lockfile.

To reproduce the [CI coverage checks](docs/maintenance.md#coverage-and-sonarqube-cloud), run `pnpm run coverage`
followed by `uv run --locked python tests/quality.py coverage`. Both line and branch coverage must reach 100%. Pull
request reports expire after one day.

Choose widely used, actively maintained libraries. For dependency changes, include the lockfile and describe any new
transitive dependencies or install scripts. See [dependency review](docs/maintenance.md#dependency-review).

## Send a pull request

Railmap uses [AGPLv3 only](LICENSE.md) with a [section 7(d) non-endorsement term](NOTICE.md). For new Railmap source
files, copy the license identifier and notice from a neighboring file. Preserve the original notices on third-party
material.

Fork the repository, make your changes on a branch, and open a pull request against `main`. Describe what changed and
how you tested it. Before-and-after screenshots help reviewers compare visual changes at the same scale. If you change a
data generator, include the updated files under `public/zones/` and leave raw downloads in `data/raw/` out of the
commit.

The [maintainer guide](docs/maintenance.md) covers feed updates and releases.
