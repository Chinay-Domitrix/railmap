// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Print a complete, navigable directory. The browser never needs station
 * catalogs, geometry, or the interactive viewer to display this page. */
import { ArrowRight, ArrowUpRight, Map as MapIcon, Moon, Search, Sun, Waypoints } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Network, Zone } from "../src/geo";
import { normalize } from "../src/search";
import settings from "./regions.json";

type Region = { zone: Zone; networks: Network[]; stations: number };
const aliases: Record<string, { aliases: string }> = settings;
const repository = "https://github.com/Chinay-Domitrix/railmap";

/** An original route motif, independent of the geographic data on the cards. */
function Junction() {
  return (
    <svg className="junction" viewBox="0 0 760 270" fill="none" aria-hidden="true">
      <g strokeWidth="9" strokeLinecap="round">
        <path stroke="#e64a41" d="M90 300 275 115Q290 100 311 100H517Q539 100 555 84L662 -23" />
        <path stroke="#1474d5" d="M108 300 284 124Q295 113 311 113H595Q615 113 630 128L793 291" />
        <path stroke="#008b6a" d="M382 -30V148Q382 167 396 181L511 296" />
        <path stroke="#f5a619" d="M193 -26 252 33Q264 45 281 45H430Q450 45 465 60L575 170Q589 184 609 184H2800" />
        <path stroke="#8855bd" d="M249 303 328 224Q342 210 362 210H482Q501 210 515 196L570 141Q585 126 606 126H2800" />
      </g>
      <g fill="var(--land)" stroke="var(--ink)" strokeWidth="3">
        <circle cx="179" cy="229" r="7" />
        <circle cx="229" cy="161" r="7" />
        <circle cx="314" cy="45" r="7" />
        <circle cx="382" cy="45" r="9" />
        <circle cx="382" cy="12" r="7" />
        <circle cx="382" cy="147" r="7" />
        <circle cx="425" cy="210" r="9" />
        <circle cx="477" cy="262" r="7" />
        <circle cx="317" cy="235" r="7" />
        <circle cx="478" cy="210" r="7" />
        <circle cx="584" cy="55" r="7" />
        <circle cx="618" cy="21" r="7" />
        <circle cx="634" cy="184" r="7" />
        <circle cx="694" cy="126" r="7" />
        <circle cx="720" cy="184" r="7" />
        <circle cx="732" cy="230" r="7" />
        <rect x="374" y="90" width="16" height="33" rx="8" />
        <rect x="320" y="91" width="14" height="31" rx="7" />
        <rect x="245" y="131" width="14" height="32" rx="7" transform="rotate(-45 252 147)" />
        <rect x="503" y="90" width="16" height="33" rx="8" />
        <rect x="588" y="103" width="16" height="33" rx="8" />
        <rect x="678" y="176" width="16" height="16" rx="8" />
        <circle cx="555" cy="156" r="9" />
      </g>
    </svg>
  );
}

function RegionCard({ zone, networks, stations }: Region) {
  const mode = zone.diagram ? "schematic" : "geographic";
  const thumbnail = "/zones/" + zone.id + "-" + mode + "-card";
  const keywords = [zone.name, zone.id, aliases[zone.id]?.aliases, ...networks.map((n) => n.name)];
  return (
    <li data-search={normalize(keywords.join(" "))} data-region={zone.id} data-default={mode}>
      <a href={"/map/" + zone.id + "/"}>
        <picture>
          <source media="(prefers-color-scheme: dark)" srcSet={thumbnail + "-dark.webp"} />
          <img alt="" loading="lazy" width="800" height="336" src={thumbnail + ".webp"} />
        </picture>
        <div className="caption">
          <div>
            <h3>{zone.name}</h3>
            <p>
              {networks.length} {networks.length === 1 ? "network" : "networks"} · {stations} stations
            </p>
          </div>
          <ArrowRight size={20} />
        </div>
      </a>
    </li>
  );
}

export function renderDirectory(regions: Region[]) {
  const ranked = [...regions].sort((a, b) => b.zone.averageDailyRidership - a.zone.averageDailyRidership);
  return renderToStaticMarkup(
    <>
      <header>
        <div className="wrap">
          <div className="brand">
            <img src="/railmap.svg" width="36" height="36" alt="" />
            Railmap
          </div>
          <nav aria-label="Railmap">
            <a href={repository}>
              GitHub <ArrowUpRight size={17} />
            </a>
            <label className="appearance" title="Appearance">
              <Sun size={20} />
              <Moon size={20} />
              <select aria-label="Appearance" id="appearance">
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
          </nav>
        </div>
      </header>
      <main>
        <section className="banner" aria-labelledby="title">
          <div className="wrap">
            <Junction />
            <h1 id="title">
              North American <span>rail maps</span>
            </h1>
            <label className="search">
              <Search size={21} />
              <input
                id="search"
                type="search"
                aria-label="Search regions or networks"
                aria-keyshortcuts="/"
                placeholder="Search regions or networks"
                autoComplete="off"
              />
              <kbd>/</kbd>
            </label>
          </div>
        </section>
        <section className="wrap directory" aria-labelledby="regions">
          <div className="toolbar">
            <h2 id="regions">
              Regions{" "}
              <span id="count" aria-live="polite">
                {ranked.length}
              </span>
            </h2>
            <fieldset className="modes" aria-label="Map style">
              <label>
                <input type="radio" name="view" value="schematic" defaultChecked />
                <Waypoints size={17} />
                Schematic
              </label>
              <label>
                <input type="radio" name="view" value="geographic" />
                <MapIcon size={17} />
                Geographic
              </label>
            </fieldset>
          </div>
          <ul>
            {ranked.map((region) => (
              <RegionCard key={region.zone.id} {...region} />
            ))}
          </ul>
          <div hidden id="empty">
            <h3>No matching regions</h3>
            <button type="button" id="clear">
              Clear search
            </button>
          </div>
        </section>
      </main>
      <footer className="wrap">
        <a href={repository + "#license"}>Railmap source code (AGPLv3)</a>
        <a href="https://www.openstreetmap.org/copyright">Some map data © OpenStreetMap contributors</a>
        <a href={repository + "/issues/new"}>
          Report an issue <ArrowUpRight size={15} />
        </a>
      </footer>
    </>
  );
}
