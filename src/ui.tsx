// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Shared server and browser controls. Header and App render from the same
 * read-only snapshot at build time and at hydration. Keep browser APIs inside
 * effects and event handlers. Send map operations through Controls so search,
 * buttons and keyboard gestures use the same camera and zoom limits.
 */
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from "react";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";
import { borderDashes, borderInk } from "./borders";
import { AssetError, readAsset } from "./assets";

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
  Clock3,
  Waypoints,
  Map as MapIcon,
  MapPin,
  ChevronDown,
  Search,
  X,
  Info,
  Sun,
  Moon,
  Monitor,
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
import { description, search, searchIndex, type Destination, type ResultGroup } from "./search";
import type { Controls } from "./main";
import type { ZoneData } from "./geo";
import type { Format } from "./export";
import { hourLabel, periodLabel, weekdays } from "./timetable";
import { footer, swatches } from "./key";

/** One visit to a detail card. The map controller owns the order of visits. */
export type Panel =
  | { type: "network"; id: string }
  | { type: "line"; id: string }
  | { type: "station"; i: number }
  | { type: "corridor"; routes: string[] };
const scrollPositions = new WeakMap<Panel, number>();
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

// The build writes standalone SVGs, PNGs, JPEGs and raw JPEG XL codestreams.
// A proxy can return its block page with status 200 and the original MIME
// type. Check just the file signature without decoding a poster-sized image.
const posterHeaders: Record<Format, string> = {
  svg: "<svg ",
  png: "\x89PNG\r\n\x1a\n",
  jpeg: "\xff\xd8\xff",
  jxl: "\xff\x0a"
};

function poster(name: string, format: Format) {
  return readAsset("/downloads/" + name, async (response) => {
    const file = await response.blob();
    const expected = posterHeaders[format];
    const prefix = await file.slice(0, expected.length).arrayBuffer();
    if (String.fromCharCode(...new Uint8Array(prefix)) !== expected) throw Error("Unexpected poster format");
    return file;
  });
}

function saveFile(name: string, file: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

/** Default to the current view after a selection, filter or label change. Recheck on every open. */
function ExportMap({ ctrl }: Props) {
  const [open, setOpen] = useState(false),
    [format, setFormat] = useState<Format>("svg"),
    [size, setSize] = useState(2);
  const [key, setKey] = useState(true),
    [quality, setQuality] = useState(90);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | AssetError>("");
  const [full, setFull] = useState(true);
  const ctx = ctrl.state;
  const width = ctx.cam.width,
    height = ctx.cam.height + (open && key ? footer(ctx).height : 0);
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
    setError("");
    setBusy(true);
    try {
      const base = "railmap-" + ctx.data.zone.id;
      if (full) {
        const name = base + (ctx.data.schematic ? "-schematic." : "-geographic.") + format;
        saveFile(name, await poster(name, format));
      } else {
        const [{ encode }] = await Promise.all([import("./export"), ctrl.ready()]);
        saveFile(base + "." + format, await encode(ctrl.state, format, key, multiplier, quality));
      }
      setOpen(false);
    } catch (e) {
      console.error(e);
      setError(e instanceof AssetError ? e : "Try a smaller size or reload the page.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        setError("");
        if (v)
          setFull(
            ctx.view.showNames &&
              ctx.view.visible.size === ctx.data.networks.size &&
              ctx.view.hour === undefined &&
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
            {full ? (
              <>
                {ctx.posterSize.join(" × ")} px · Map key included{ctx.view.hour !== undefined && " · All hours"}
                <span className="printNote"> · Light background</span>
              </>
            ) : (
              "Save what’s on screen at the current zoom, including visible networks and labels."
            )}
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
              <strong>Could not export the map</strong>
              {error instanceof AssetError ? (
                <>
                  {error.reason}
                  <code>{error.url}</code>
                  {error.advice}
                </>
              ) : (
                error
              )}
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
/** Base UI owns popup placement, focus, selection, scrolling, and dismissal.
 * Railmap supplies ranked destinations and the global slash shortcut. */
function SearchBox({ ctrl }: Props) {
  const { data } = ctrl.state;
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const index = useMemo(() => open && searchIndex(data), [open, data]);
  const groups = useMemo(() => (index ? search(index, term) : []), [index, term]);

  function show() {
    setOpen(true);
    // The narrow layout reveals its input only when the picker opens.
    requestAnimationFrame(() => input.current?.focus());
  }
  useEffect(() => {
    // Once open, the combobox owns keyboard input, including literal slashes.
    if (open) return;
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        e.target !== input.current &&
        !ctrl.state.pendingZone &&
        !document.querySelector("[role=dialog]")
      ) {
        e.preventDefault();
        show();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, ctrl]);

  return (
    <>
      <div id="searchbox" data-open={open}>
        <Combobox.Root<Destination>
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setTerm("");
          }}
          items={groups}
          autoHighlight
          filter={null}
          inputValue={term}
          onInputValueChange={setTerm}
          itemToStringLabel={(item) => item.name}
          value={null}
          onValueChange={(item) => {
            if (!item) return;
            if (typeof item.target === "number") ctrl.station(item.target);
            else ctrl.line(item.target);
            input.current?.blur();
          }}
        >
          <Combobox.InputGroup className="input">
            <Search />
            <Combobox.Input
              ref={input}
              aria-label="Search stations or lines"
              placeholder="Search stations or lines"
              autoCapitalize="none"
              enterKeyHint="search"
              spellCheck={false}
            />
            {!open && <kbd>/</kbd>}
            {term ? (
              <Combobox.Clear keepMounted id="clear" className="icon" aria-label="Clear search">
                <X />
              </Combobox.Clear>
            ) : (
              open && (
                <Combobox.Trigger id="clear" className="icon" aria-label="Close search">
                  <X />
                </Combobox.Trigger>
              )
            )}
          </Combobox.InputGroup>
          <Combobox.Portal>
            <Combobox.Positioner className="searchPositioner" sideOffset={9} collisionPadding={12}>
              <Combobox.Popup className="card searchPopup">
                <Combobox.Empty>No stations or lines found.</Combobox.Empty>
                <Combobox.List aria-label="Search results">
                  {(group: ResultGroup) => (
                    <Combobox.Group key={group.label} items={group.items}>
                      <Combobox.GroupLabel className="subhead">{group.label}</Combobox.GroupLabel>
                      <Combobox.Collection>
                        {(item: Destination) => <SearchOption key={item.target} data={data} item={item} />}
                      </Combobox.Collection>
                    </Combobox.Group>
                  )}
                </Combobox.List>
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
      <button id="searchMobile" className="icon" aria-label="Open search" onClick={show}>
        <Search />
      </button>
    </>
  );
}

/** Show the operator for a route and connecting services for a station. */
function SearchOption({ data, item }: { data: ZoneData; item: Destination }) {
  const target = item.target;
  let icon, detail;
  if (typeof target === "number") {
    icon = <TrainFront />;
    detail = description(data, data.rail.stations[target].routes);
  } else {
    const route = data.routes.get(target)!;
    const network = data.networks.get(route.network)!;
    icon = (
      <span className="lineSample" style={cssColor(route.color || network.color)}>
        <LineIcon />
      </span>
    );
    detail = network.name;
  }
  return (
    <Combobox.Item value={item}>
      {icon}
      <span>
        {item.name}
        <small>{detail}</small>
      </span>
      <ChevronRight />
    </Combobox.Item>
  );
}

const appearances = [
  ["system", "System", Monitor],
  ["light", "Light", Sun],
  ["dark", "Dark", Moon]
] as const;

/** The head script owns the resolved theme, even during hydration. Read the
 * preference only when the menu opens, without re-rendering the map. */
function Appearance() {
  const [choice, setChoice] = useState("system");
  function select(value: string) {
    setChoice(value);
    const root = document.documentElement;
    root.dataset.appearance = value;
    root.dispatchEvent(new Event("appearancechange"));
    try {
      localStorage.setItem("railmap.appearance", value);
    } catch {
      // Private browsing can allow reads but reject writes. Keep this tab usable.
    }
  }
  return (
    <Menu.Root modal={false} onOpenChange={() => setChoice(document.documentElement.dataset.appearance!)}>
      <Menu.Trigger className="icon" id="appearance" aria-label="Appearance" title="Appearance">
        <Sun />
        <Moon />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={8} className="zonePositioner">
          <Menu.Popup className="card zoneMenu themeMenu">
            <div className="subhead">Appearance</div>
            <Menu.RadioGroup value={choice} onValueChange={select}>
              {appearances.map(([value, label, Icon]) => (
                <Menu.RadioItem key={value} value={value} closeOnClick>
                  <Icon />
                  {label}
                  <Menu.RadioItemIndicator>
                    <Check />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Render the zone picker, search and dialogs separately from the controls over the map. */
export function Header({ ctrl, onReady }: Props & { onReady?: () => void }) {
  const { data, zones, sources, canSwitch, pendingZone } = ctrl.state;
  const displayedZone = pendingZone ?? data.zone;
  // Keep the registered objects that key in-flight requests and cached sheets.
  const rankedZones = useMemo(
    () => [...zones].sort((a, b) => b.averageDailyRidership - a.averageDailyRidership),
    [zones]
  );
  const [about, setAbout] = useState(false);
  // The closed picker has no index. It reads the active catalog on open,
  // so changing the map need not remount the combobox and its focus hooks.
  const picker = useMemo(() => <SearchBox ctrl={ctrl} />, [ctrl]);
  // Hydration is asynchronous. Wait for child effects, including the search
  // shortcut listener, before reporting that the map accepts keyboard input.
  useEffect(() => onReady?.(), [onReady]);
  return (
    <>
      <div className="area">
        <a
          id="home"
          href={data.schematic ? "/" : "/?view=geographic"}
          aria-label="Railmap home"
          title="Browse all regions"
        >
          <img src="/railmap.svg" width="36" height="36" alt="" />
          Railmap
        </a>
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
        <Menu.Root modal={false}>
          <Menu.Trigger id="zone">
            <MapPin />
            <span>{displayedZone.name}</span>
            <ChevronDown />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="start" sideOffset={8} className="zonePositioner">
              <Menu.Popup className="card zoneMenu">
                <div className="subhead">Map zones</div>
                {rankedZones.map((z) => (
                  <Menu.Item
                    key={z.id}
                    onPointerDown={(event) => {
                      if (event.button === 0) ctrl.pressZone(z);
                    }}
                    onPointerCancel={ctrl.cancelPress}
                    onClick={() => ctrl.zone(z)}
                  >
                    {z.name}
                    {z.anchorCity && <small> {z.anchorCity}</small>}
                    {displayedZone.id === z.id && <Check />}
                  </Menu.Item>
                ))}
                <Menu.Item onClick={ctrl.resetMap}>
                  <LocateFixed />
                  Reset map and filters
                </Menu.Item>
                <Menu.Item onClick={() => setAbout(true)}>
                  <Info />
                  About this map
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      {picker}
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
                Drag to pan. Pinch or scroll to zoom. Double-tap or double-click to zoom in. For one-handed zoom, hold
                the second tap and drag down to zoom in or up to zoom out.
              </p>
              <p>
                Select a station for connections or choose a line to trace it. The eye beside each network toggles its
                visibility.
              </p>
              <h3>Map data</h3>
              <div dangerouslySetInnerHTML={{ __html: sources }} />
              <p>
                The schematic spaces stations for readability. The geographic view shows approximate route alignments.
                Shading marks areas outside the mapped region.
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
        <Appearance />
        <ExportMap ctrl={ctrl} />
      </div>
    </>
  );
}

/** A recurring local hour is independent of the viewer's own time zone.
 * Keep edits in the dialog until Apply so scrolling the hours never redraws
 * a dense map. Native selects also use the mobile platform's picker. */
function ServiceHours({ ctrl }: Props) {
  const { data, view } = ctrl.state;
  const [open, setOpen] = useState(false);
  const slot = view.hour ?? 8;
  const label = view.hour === undefined ? "All hours" : periodLabel(slot);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="serviceTime" aria-label={"Service hours: " + label}>
        <Clock3 />
        {label}
        <ChevronRight />
      </Dialog.Trigger>
      <Modal title="Service hours" id="hours">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            ctrl.setHour(Number(fields.get("day")) * 24 + Number(fields.get("hour")));
            setOpen(false);
          }}
        >
          <p>
            Choose a local hour in {data.zone.name} ({data.zone.localTime}). Stops show scheduled arrivals or departures
            during that hour. Select a line to see its route.
          </p>
          <div className="timeFields">
            <label>
              Day
              <select name="day" defaultValue={Math.floor(slot / 24)}>
                {weekdays.map((day, i) => (
                  <option key={day} value={i}>
                    {day}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Hour
              <select name="hour" defaultValue={slot % 24}>
                {Array.from({ length: 24 }, (_, i) => (
                  <option key={i} value={i}>
                    {hourLabel(i)} – {hourLabel(i + 1)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <small>{data.zone.scheduleNote}</small>
          <button type="submit" className="primary">
            Show scheduled service
          </button>
          {view.hour !== undefined && (
            <Dialog.Close className="allHours" onClick={() => ctrl.setHour()}>
              Show all hours
            </Dialog.Close>
          )}
        </form>
      </Modal>
    </Dialog.Root>
  );
}

/** Keep browsing and visibility independent. The name opens services and the eye toggles a layer. */
function Networks({ ctrl }: Props) {
  const { expanded, view } = ctrl.state;
  return (
    <div className="card" id="panel">
      <button
        id="layers"
        aria-expanded={expanded}
        aria-controls="layerBody"
        onClick={() => ctrl.toggleLayers(!expanded)}
      >
        <Layers />
        {expanded || view.hour === undefined ? "Rail networks" : periodLabel(view.hour)}
        <ChevronUp />
      </button>
      <div id="layerBody" hidden={!expanded}>
        {expanded && <LayerControls ctrl={ctrl} />}
      </div>
    </div>
  );
}

/** Phones start collapsed. Build the swatches, switches and hours dialog
 * only when the panel opens. Their values live in the map controller. */
function LayerControls({ ctrl }: Props) {
  const { data, view } = ctrl.state;
  return (
    <>
      {data.zone.timetable && <ServiceHours ctrl={ctrl} />}
      <div id="networks">
        {data.rail.networks.map((n) => {
          const on = view.visible.has(n.id);
          const colors = swatches(data, n.id);
          const background =
            colors.length > 1
              ? "linear-gradient(to right," +
                colors
                  .map(
                    (color, j) => color + " " + (100 * j) / colors.length + "% " + (100 * (j + 1)) / colors.length + "%"
                  )
                  .join(",") +
                ")"
              : undefined;
          return (
            <div key={n.id} className={"network" + (on ? "" : " off")}>
              <button data-network={n.id} title={"Browse " + n.name + " lines"} onClick={() => ctrl.showNetwork(n.id)}>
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
    </>
  );
}

/**
 * Render a network, corridor, station or line from the same catalog. Group
 * service choices by operator, but preserve the compiled stop order and
 * branch boundaries when showing a journey.
 */
function Details({ ctrl, panel: p }: Props & { panel: Panel }) {
  const { data, nearby: neighbors, hasPreviousDetail } = ctrl.state;
  const { routes, networks, rail } = data;
  // Save the offset when React detaches the card. Reusing the original panel
  // on Back restores a long list without keeping its DOM or tracking every scroll.
  const restoreScroll = useCallback(
    (card: HTMLDivElement) => {
      card.scrollTop = scrollPositions.get(p) ?? 0;
      return () => {
        scrollPositions.set(p, card.scrollTop);
      };
    },
    [p]
  );
  let title = "",
    subtitle = "",
    content: ReactNode,
    back = hasPreviousDetail ? ctrl.backToDetail : undefined;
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
        <div key={key} className="serviceGroup">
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
    content = lines.length ? (
      lines.map((r) => lineButton(r.id))
    ) : (
      <p>{p.id === "air" ? "No timetable available." : "No scheduled stops this hour."}</p>
    );
  } else if (p.type === "station") {
    const station = rail.stations[p.i];
    title = station.name;
    // Candidate stations are compiled in geographic space. Check only
    // those offering an additional service in the selected hour.
    const nearby = neighbors[p.i].flatMap((i) => {
      const s = rail.stations[i];
      if (s.routes.every((id) => station.routes.includes(id))) return [];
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
    if (!station.routes.length) subtitle = "No scheduled stops this hour.";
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
    subtitle = network.name + " · " + count + (count === 1 ? " station" : " stations");
    // A direct link to a line has no originating card.
    back ??= () => ctrl.showNetwork(r.network);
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
    <div id="detail" className="card" key={title} ref={restoreScroll}>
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
      {data.zone.timetable && <ServiceHours ctrl={ctrl} />}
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
      {ctrl.state.data.zone.openStreetMap && (
        <a className="mapCredit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
      )}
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
        {ctrl.state.data.zone.borders && (
          <span>
            <svg width="26" height="10" aria-hidden="true">
              <path
                data-borders=""
                d="M1 5H25"
                stroke={borderInk}
                strokeDasharray={borderDashes}
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            State border
          </span>
        )}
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
  const { data, view, expanded, panel } = ctrl.state;
  const first =
    data.zone.id === document.documentElement.dataset.previewZone && !!data.schematic === !!data.zone.diagram;
  const controls = document.getElementById("controls")!,
    bar = document.getElementById("header")!;
  const defaultState =
    first &&
    expanded &&
    ctrl.state.canZoomIn &&
    ctrl.state.canZoomOut &&
    !panel &&
    view.hour === undefined &&
    view.showNames &&
    view.visible.size === data.networks.size;
  const root = defaultState ? hydrateRoot(controls, <App ctrl={ctrl} />) : createRoot(controls);
  const renderHeader = () => <Header ctrl={ctrl} onReady={onReady} />;
  const header = first ? hydrateRoot(bar, renderHeader()) : createRoot(bar);
  if (!defaultState) root.render(<App ctrl={ctrl} />);
  if (!first) header.render(renderHeader());
  let shown = data;
  return (panelChanged: boolean) => {
    // Header controls depend on the current projection and pending navigation.
    // A pin move should not reconcile the menus, search and export dialog.
    const state = ctrl.state;
    if (!panelChanged || state.data !== shown) {
      header.render(renderHeader());
      shown = state.data;
    }
    if (!panelChanged) return;
    // The viewer calls this from its animation frame. Commit a station card
    // in that frame, before the compositor starts drawing the destination.
    const renderPanel = () => root.render(<App ctrl={ctrl} />);
    if (state.panel?.type === "station") flushSync(renderPanel);
    else startTransition(renderPanel);
  };
}
