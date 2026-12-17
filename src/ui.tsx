// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Shared server and browser controls. Header and App render from the same
 * read-only snapshot at build time and at hydration. Keep browser APIs inside
 * effects and event handlers. Send map operations through Controls so search,
 * buttons and keyboard gestures use the same camera and zoom limits.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";

import { Checkbox } from "@base-ui/react/checkbox";
import { Combobox } from "@base-ui/react/combobox";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Switch } from "@base-ui/react/switch";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import {
  Waypoints,
  Map as MapIcon,
  MapPin,
  ChevronDown,
  Search,
  X,
  Info,
  Download,
  Layers,
  ChevronUp,
  Type,
  Maximize,
  Plus,
  Minus,
  LocateFixed,
  Eye,
  EyeOff,
  ArrowLeft,
  ChevronRight,
  Check,
  TrainFront,
  Route as LineIcon
} from "lucide-react";
import type { Controls } from "./main";
import type { ZoneData } from "./geo";
import type { Format } from "./export";
import { footer, swatches } from "./key";

/**
 * Only one detail panel is mounted. A line remembers its originating station
 * index in prev. A station remembers its originating line ID in previous.
 * These fields describe a one-step Back action, independent of browser history.
 */
export type Panel =
  | { type: "network"; id: string }
  | { type: "line"; id: string; prev?: number }
  | { type: "station"; i: number; previous?: string }
  | { type: "corridor"; routes: string[] };
type Props = { ctrl: Controls };
const cssColor = (color: string) => ({ "--color": color }) as CSSProperties;
function Modal({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <Dialog.Portal>
      <Dialog.Backdrop className="overlay" />
      <Dialog.Popup id={id} className="modal" aria-describedby={undefined}>
        <div className="dialogTitle">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close className="icon" aria-label="Close">
            <X />
          </Dialog.Close>
        </div>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  );
}

/** Default to the current view after a selection, filter or label change. Recheck on every open. */
function ExportMap({ ctrl }: Props) {
  const [open, setOpen] = useState(false),
    [format, setFormat] = useState<Format>("svg"),
    [size, setSize] = useState(2);
  const [key, setKey] = useState(true),
    [quality, setQuality] = useState(90);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const [full, setFull] = useState(true);
  const ctx = ctrl.state;
  const width = ctx.cam.width,
    height = ctx.cam.height + (key ? footer(ctx).height : 0);
  // A multiplier scales both axes. Bound extra raster memory by pixel
  // count as well as longest side, including the optional legend height.
  const choices = [1, 2, 3, 4].filter(
    (k) => k === 1 || (width * height * k * k <= 16000000 && Math.max(width, height) * k <= 8192)
  );
  const multiplier = choices.includes(size) ? size : 1;
  /**
   * Use the prebuilt poster for a full network. A custom view must wait for
   * the map and encoder module, then save a clone of the displayed layers.
   * Keep the dialog open on failure so the user can retry with a smaller size.
   */
  async function download() {
    setError(false);
    setBusy(true);
    try {
      if (full) {
        const name =
          "railmap-" + ctx.data.zone.id + "-" + (ctx.data.schematic ? "schematic" : "geographic") + "." + format;
        const link = document.createElement("a");
        if (format === "jxl") {
          const url = "/zones/" + name.slice(0, -4) + "-download.js";
          const { default: download } = await import(/* @vite-ignore */ url);
          link.href = download;
        } else link.href = "/downloads/" + name;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
        setOpen(false);
        return;
      }
      const [{ encode }] = await Promise.all([import("./export"), ctrl.ready()]);
      const out = await encode(ctx, format, key, multiplier, quality);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(out);
      link.download = "railmap-" + ctx.data.zone.id + "." + format;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      setOpen(false);
    } catch (e) {
      console.error(e);
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        setError(false);
        if (v)
          setFull(
            ctx.view.showNames &&
              ctx.view.visible.size === ctx.data.networks.size &&
              !ctx.view.highlight &&
              ctx.view.selected === undefined
          );
      }}
    >
      <Dialog.Trigger className="primary" id="export" aria-label="Export map">
        <Download />
        <span>Export map</span>
      </Dialog.Trigger>
      <Modal id="exporter" title="Export map">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void download();
          }}
        >
          <ToggleGroup
            className="scope"
            aria-label="Export area"
            value={[full ? "full" : "custom"]}
            onValueChange={([v]) => v && setFull(v === "full")}
          >
            <Toggle value="full">Full network</Toggle>
            <Toggle value="custom">Current view</Toggle>
          </ToggleGroup>
          <p>
            {full
              ? "All networks and the map key, ready to download."
              : "Save the area on screen with your visible networks and labels."}
          </p>
          <fieldset>
            <legend>File format</legend>
            <RadioGroup
              className="formats"
              aria-label="File format"
              value={format}
              onValueChange={(v) => setFormat(v as Format)}
            >
              {(["svg", "png", "jxl", "jpeg"] as const).map((f) => (
                <Radio.Root
                  nativeButton
                  render={<button type="button" />}
                  key={f}
                  value={f}
                  aria-label={f.toUpperCase()}
                >
                  <b>{f.toUpperCase()}</b>
                  <small>{f === "svg" ? "Vector" : f === "jpeg" ? "Lossy" : "Lossless"}</small>
                </Radio.Root>
              ))}
            </RadioGroup>
          </fieldset>
          {!full && (
            <>
              {format !== "svg" && (
                <label className="setting">
                  Resolution
                  <select value={multiplier} onChange={(e) => setSize(+e.target.value)}>
                    {choices.map((k) => (
                      <option key={k} value={k}>
                        {k}× · {width * k} × {height * k} px
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {format === "jpeg" && (
                <label className="setting">
                  Quality
                  <input
                    type="range"
                    min="10"
                    max="100"
                    value={quality}
                    onChange={(e) => setQuality(+e.target.value)}
                  />
                  <output>{quality}%</output>
                </label>
              )}
              <label className="check">
                <Checkbox.Root
                  nativeButton
                  render={<button type="button" />}
                  checked={key}
                  onCheckedChange={(v) => setKey(v === true)}
                >
                  <Checkbox.Indicator>
                    <Check />
                  </Checkbox.Indicator>
                </Checkbox.Root>
                Include map key
              </label>
            </>
          )}
          {error && (
            <p id="error" role="alert">
              Could not export this view. Try a smaller size or reload the page.
            </p>
          )}
          <button className="primary" type="submit" disabled={busy}>
            <Download />
            {busy ? "Preparing" : "Download"} {format.toUpperCase()}
          </button>
        </form>
      </Modal>
    </Dialog.Root>
  );
}
const normalize = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[–·.\-\/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Disambiguate repeated station names with their operators and subway service letters or numbers. */
function description(data: ZoneData, ids: string[]) {
  const names = [...new Set(ids.map((id) => data.networks.get(data.routes.get(id)!.network)!.name))];
  const subway = ids.filter((id) => id.startsWith("subway-")).map((id) => id.slice(7));
  return [...names, ...(subway.length ? [subway.join(" ")] : [])].join(" · ");
}

interface SearchResult {
  id: string;
  name: string;
  desc: string;
  rank: number;
  select(): void;
}

// Keep the visible option and the combobox's accessible text in sync.
const resultLabel = (item: SearchResult) => item.name;

/**
 * Search the catalog, including hidden layers and stations omitted at the
 * current scale. Empty input shows the first eight editorial landmarks.
 * Exact matches outrank prefixes, word starts and substrings. An operator
 * match carries a penalty so its services follow direct station matches.
 */
function SearchBox({ ctrl }: Props) {
  const { data } = ctrl.state;
  const [open, setOpen] = useState(false),
    [term, setTerm] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo<SearchResult[]>(() => {
    if (!open) return [];
    const q = normalize(term);
    function score(name: string) {
      const candidate = normalize(name);
      if (candidate === q) return 0;
      if (candidate.startsWith(q)) return 1;
      if (candidate.includes(" " + q)) return 2;
      return candidate.includes(q) ? 3 : 9;
    }
    const items = data.rail.stations.flatMap((s, i) => {
      const rank = q
        ? Math.min(
            score(s.name),
            score(data.labels.labels[s.name] || s.name),
            ...(data.labels.aliases?.[s.name] || []).map(score)
          )
        : data.labels.major.indexOf(s.name);
      return rank >= 0 && rank < 8
        ? [
            {
              name: s.name,
              desc: description(data, s.routes),
              rank,
              id: "s" + i,
              select: () => ctrl.station(i)
            }
          ]
        : [];
    });
    if (q)
      for (const r of data.rail.routes) {
        const desc = data.networks.get(r.network)!.name;
        const rank = Math.min(score(r.name), score(desc) + 2);
        if (rank < 8) items.push({ name: r.name, desc, rank, id: "r" + r.id, select: () => ctrl.line(r.id) });
      }
    return items.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length).slice(0, 15);
  }, [open, term, data]);
  function finishSearch(item?: SearchResult | null) {
    item?.select();
    setOpen(false);
    setTerm("");
    input.current?.blur();
  }
  function show() {
    setOpen(true);
    requestAnimationFrame(() => input.current?.focus());
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && e.target instanceof Element && e.target.closest("#searchbox")) finishSearch();
      if (e.key === "/" && e.target !== input.current && !document.querySelector("[role=dialog]")) {
        e.preventDefault();
        show();
      }
    };
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest("#searchbox,#searchMobile")) finishSearch();
    };
    document.addEventListener("keydown", key);
    // Map gestures need no search listener while the results are closed.
    if (open) document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);
  return (
    <>
      <div id="searchbox" data-open={open}>
        {/* The map ranks aliases and service names together. A second text
            filter would discard results whose visible name differs from the alias. */}
        <Combobox.Root<SearchResult>
          inline
          items={results}
          autoHighlight
          filter={null}
          inputValue={term}
          onInputValueChange={setTerm}
          itemToStringLabel={resultLabel}
          value={null}
          onValueChange={finishSearch}
        >
          <div className="input">
            <Search />
            <Combobox.Input
              ref={input}
              onFocus={() => setOpen(true)}
              aria-expanded={open}
              aria-label="Search stations or lines"
              placeholder="Search stations or lines"
              spellCheck={false}
            />
            {!open ? (
              <kbd>/</kbd>
            ) : (
              <button
                id="clear"
                aria-label="Clear search"
                className="icon"
                onClick={() => (term ? (setTerm(""), show()) : finishSearch())}
              >
                <X />
              </button>
            )}
          </div>
          {open && (
            <Combobox.List className="card popover" aria-label="Search results">
              {!term && <div className="subhead">Major stations</div>}
              {!results.length && <p>No stations or lines found.</p>}
              {results.map((item) => (
                <Combobox.Item key={item.id} value={item}>
                  {item.id.startsWith("s") ? <TrainFront /> : <LineIcon />}
                  <span>
                    {resultLabel(item)}
                    <small>{item.desc}</small>
                  </span>
                </Combobox.Item>
              ))}
            </Combobox.List>
          )}
        </Combobox.Root>
      </div>
      <button id="searchMobile" className="icon" aria-label="Open search" onClick={show}>
        <Search />
      </button>
    </>
  );
}

/** Render the zone picker, search and dialogs separately from the controls over the map. */
export function Header({ ctrl, onReady }: Props & { onReady?: () => void }) {
  const { data, zones, sources, canSwitch } = ctrl.state;
  const [about, setAbout] = useState(false);
  // Hydration is asynchronous. Wait for child effects, including the search
  // shortcut listener, before reporting that the map accepts keyboard input.
  useEffect(() => onReady?.(), [onReady]);
  return (
    <>
      <button id="home" aria-label="Railmap home" onClick={ctrl.home} title="Return to the starting view">
        <img src="/railmap.svg" width="36" height="36" alt="" />
        Railmap
      </button>
      <div className="area">
        {canSwitch && (
          <ToggleGroup
            id="modes"
            className="card"
            aria-label="Map style"
            value={[data.schematic ? "schematic" : "geographic"]}
            onValueChange={([v]) => v && ctrl.switchView(v)}
          >
            <Toggle id="schematic" value="schematic">
              <Waypoints />
              Schematic
            </Toggle>
            <Toggle id="geographic" value="geographic">
              <MapIcon />
              Geographic
            </Toggle>
          </ToggleGroup>
        )}
        <Menu.Root>
          <Menu.Trigger id="zone">
            <MapPin />
            <span>{data.zone.name}</span>
            <ChevronDown />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="start" sideOffset={8} className="zonePositioner">
              <Menu.Popup className="card zoneMenu">
                <div className="subhead">Map zones</div>
                {zones.map((z) => (
                  <Menu.Item key={z.id} onClick={() => ctrl.zone(z)}>
                    {z.name}
                    {data.zone.id === z.id && <Check />}
                  </Menu.Item>
                ))}
                <Menu.Item onClick={() => setAbout(true)}>
                  <Info />
                  About this map
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <SearchBox ctrl={ctrl} />
      <div className="actions">
        <Dialog.Root open={about} onOpenChange={setAbout}>
          <Dialog.Trigger id="info" className="icon" aria-label="About Railmap" title="About Railmap">
            <Info />
          </Dialog.Trigger>
          <Modal id="about" title="About Railmap">
            <div className="dialogBody">
              <p>
                {data.zone.name} · {data.rail.stations.length} station records on {data.networks.size} networks.
                Snapshot from {data.rail.date}.
              </p>
              <p>
                Drag to pan. Scroll, pinch or double-click to zoom. Select a station for connections or choose a
                line to trace it. The eye beside each network toggles its visibility.
              </p>
              <h3>Map data</h3>
              <div dangerouslySetInnerHTML={{ __html: sources }} />
              <p>
                The schematic spaces stations for readability. The geographic view shows approximate route
                alignments. Shading marks areas outside the mapped region.
              </p>
              <p>Railmap is independent. Check with the operator for schedules, closures, and accessible trips.</p>
              <p className="license-links">
                <a href="https://github.com/Chinay-Domitrix/railmap" target="_blank" rel="noopener">
                  Source code
                </a>
                <a href="/LICENSE.txt" target="_blank" rel="noopener">
                  GNU AGPL v3
                </a>
                <a href="/NOTICE.txt" target="_blank" rel="noopener">
                  Non-endorsement
                </a>
              </p>
            </div>
          </Modal>
        </Dialog.Root>
        <ExportMap ctrl={ctrl} />
      </div>
    </>
  );
}

/** Keep browsing and visibility independent. The name opens services and the eye toggles a layer. */
function Networks({ ctrl }: Props) {
  const { data, expanded, view } = ctrl.state;
  return (
    <div className="card" id="panel">
      <button
        id="layers"
        aria-expanded={expanded}
        aria-controls="layerBody"
        onClick={() => ctrl.toggleLayers(!expanded)}
      >
        <Layers />
        Rail networks
        <ChevronUp />
      </button>
      <div id="layerBody" hidden={!expanded}>
        <div id="networks">
          {data.rail.networks.map((n) => {
            const on = view.visible.has(n.id);
            const colors = swatches(data, n.id);
            const background =
              colors.length > 1
                ? "linear-gradient(to right," +
                  colors
                    .map(
                      (color, j) =>
                        color + " " + (100 * j) / colors.length + "% " + (100 * (j + 1)) / colors.length + "%"
                    )
                    .join(",") +
                  ")"
                : undefined;
            return (
              <div key={n.id} className={"network" + (on ? "" : " off")}>
                <button
                  data-network={n.id}
                  title={"Browse " + n.name + " lines"}
                  onClick={() => ctrl.showNetwork(n.id)}
                >
                  <span className="track" style={{ ...cssColor(colors[0]), background }} />
                  {n.name}
                </button>
                <button
                  className="icon"
                  aria-pressed={on}
                  aria-label={(on ? "Hide " : "Show ") + n.name}
                  title={(on ? "Hide " : "Show ") + n.name}
                  onClick={() => ctrl.toggle(n.id)}
                >
                  {on ? <Eye /> : <EyeOff />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="switchrow">
          <label htmlFor="labels">
            <Type />
            Station labels
            <Switch.Root
              nativeButton
              render={<button type="button" />}
              id="labels"
              aria-label="Station labels"
              checked={view.showNames}
              onCheckedChange={ctrl.labels}
            >
              <Switch.Thumb />
            </Switch.Root>
          </label>
        </div>
      </div>
    </div>
  );
}

/**
 * Render a network, corridor, station or line from the same catalog. Group
 * service choices by operator, but preserve the compiled stop order and
 * branch boundaries when showing a journey.
 */
function Details({ ctrl, panel: p }: Props & { panel: Panel }) {
  const { data, geographic } = ctrl.state;
  const { routes, networks, rail } = data;
  let title = "",
    subtitle = "",
    content: ReactNode,
    back: (() => void) | undefined;
  function lineButton(id: string) {
    const r = routes.get(id)!;
    return (
      <button key={id} onClick={() => ctrl.line(id)}>
        {r.color && <span className="dot" style={cssColor(r.color)} />}
        {r.name}
        <ChevronRight />
      </button>
    );
  }
  function services(ids: string[]) {
    return [...new Set(ids.map((id) => routes.get(id)!.network))].map((key) => {
      const n = networks.get(key)!;
      return (
        <div key={key}>
          <div className="subhead">
            <span className="dot" style={cssColor(n.color)} />
            {n.name}
          </div>
          {ids.filter((id) => routes.get(id)!.network === key).map(lineButton)}
        </div>
      );
    });
  }
  if (p.type === "network") {
    const lines = rail.routes.filter((r) => r.network === p.id);
    title = networks.get(p.id)!.name;
    subtitle = lines.length + (lines.length === 1 ? " line" : " lines");
    content = lines.map((r) => lineButton(r.id));
  } else if (p.type === "station") {
    const station = rail.stations[p.i];
    title = station.name;
    // Always test proximity in projected geographic degrees. Diagram spacing
    // is editorial and could suggest a connection across a river.
    const [x, y] = geographic.rail.stations[p.i].xy;
    const nearby = geographic.rail.stations.flatMap((s, i) => {
      if (
        p.i === i ||
        Math.hypot(x - s.xy[0], y - s.xy[1]) > 0.0039 ||
        s.routes.every((id) => station.routes.includes(id))
      )
        return [];
      return [
        <button key={i} onClick={() => ctrl.station(i)}>
          <span>
            {s.name}
            <small>{description(data, s.routes)}</small>
          </span>
          <ChevronRight />
        </button>
      ];
    });
    const count = new Set(station.routes.map((id) => routes.get(id)!.network)).size;
    subtitle =
      count > 1 ? count + " networks · " + station.routes.length + " services" : description(data, station.routes);
    if (p.previous) back = () => ctrl.line(p.previous!);
    content = (
      <>
        {nearby.length > 0 && (
          <>
            <div className="subhead">Nearby stops</div>
            {nearby}
          </>
        )}
        {services(station.routes)}
      </>
    );
  } else if (p.type === "line") {
    const r = routes.get(p.id)!;
    const network = networks.get(r.network)!;
    // Branch junctions and loop returns appear more than once. Deduplicate
    // only the headline count. The list needs each visit in travel order.
    const count = new Set(r.stopSequences.flat()).size;
    title = r.name;
    subtitle = network.name + " · " + count + " stations";
    back = p.prev === undefined ? () => ctrl.showNetwork(r.network) : () => ctrl.station(p.prev!);
    content = (
      <>
        {r.note && <p>{r.note}</p>}
        {r.approximate && <p>This alignment is approximate.</p>}
        {r.stopSequences.map((sequence, section) => {
          const from = rail.stations[sequence[0]].name;
          const to = rail.stations[sequence.at(-1)!].name;
          const heading = section ? "Branch · " + from + " → " + to : "Stations in order";
          return (
            <section key={section} style={cssColor(r.color || network.color)}>
              <div className="subhead">{heading}</div>
              <ol className="stopSequence" aria-label={heading}>
                {sequence.map((i, position) => (
                  <li key={position}>
                    <button onClick={() => ctrl.station(i)}>
                      <i className="stopSymbol" />
                      {rail.stations[i].name}
                      <ChevronRight />
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          );
        })}
      </>
    );
  } else {
    title = "Lines here";
    subtitle = p.routes.length + " nearby services";
    content = services(p.routes);
  }
  return (
    <div id="detail" className="card" key={title}>
      <div className="title">
        <div>
          {back && (
            <button className="back" onClick={back}>
              <ArrowLeft />
              Back
            </button>
          )}
          <h2>{title}</h2>
          <small>{subtitle}</small>
        </div>
        <button className="icon close" aria-label="Close details" onClick={ctrl.closeDetail}>
          <X />
        </button>
      </div>
      <div className="list">{content}</div>
    </div>
  );
}

/** Render controls over the map. Viewer owns the SVG independently of the React tree. */
export function App({ ctrl }: Props) {
  const { panel, canZoomIn, canZoomOut } = ctrl.state;
  return (
    <>
      {panel ? <Details ctrl={ctrl} panel={panel} /> : <Networks ctrl={ctrl} />}
      <div id="mapTools">
        <button
          className="card icon"
          id="fit"
          aria-label="Fit full network"
          title="Fit full network"
          onClick={ctrl.fit}
        >
          <Maximize />
        </button>
        <div className="card zoom">
          <button
            className="icon"
            id="in"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={!canZoomIn}
            onClick={() => ctrl.zoom(1.55)}
          >
            <Plus />
          </button>
          <button
            className="icon"
            id="out"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={!canZoomOut}
            onClick={() => ctrl.zoom(1 / 1.55)}
          >
            <Minus />
          </button>
        </div>
        <button className="card icon" id="reset" aria-label="Reset view" title="Reset view" onClick={ctrl.reset}>
          <LocateFixed />
        </button>
      </div>
      <div id="legend" className="card">
        <span>
          <i className="stopSymbol" />
          Station
        </span>
        <span>
          <i className="stopSymbol major" />
          Major station
        </span>
        <span>
          <i className="stopSymbol transfer" />
          Interchange
        </span>
      </div>
    </>
  );
}

/**
 * Reuse the prebuilt header and controls when their first render agrees
 * with the markup from generate.tsx. A bookmark or narrow viewport can
 * change the panel without changing the header, so decide independently.
 * Return a render callback for main.ts to invoke when control state changes.
 */
export function mountControls(ctrl: Controls, onReady: () => void) {
  const { data, zones, view, expanded, panel } = ctrl.state;
  const first = data.zone.id === zones[0].id && !!data.schematic === !!data.zone.diagram;
  const controls = document.getElementById("controls")!,
    bar = document.getElementById("header")!;
  const defaultState =
    first &&
    expanded &&
    ctrl.state.canZoomIn &&
    ctrl.state.canZoomOut &&
    !panel &&
    view.showNames &&
    view.visible.size === data.networks.size;
  const root = defaultState ? hydrateRoot(controls, <App ctrl={ctrl} />) : createRoot(controls);
  const renderHeader = () => <Header ctrl={ctrl} onReady={onReady} />;
  const header = first ? hydrateRoot(bar, renderHeader()) : createRoot(bar);
  if (!defaultState) root.render(<App ctrl={ctrl} />);
  if (!first) header.render(renderHeader());
  return () => {
    header.render(renderHeader());
    root.render(<App ctrl={ctrl} />);
  };
}
