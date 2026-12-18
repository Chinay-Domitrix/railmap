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

/** The banner crops these decorative routes to its height. Extend the ends
 * beyond the viewBox and leave the upper right clear for the controls. */
function Junction() {
  return (
    <svg className="junction" viewBox="0 0 760 270" fill="none" aria-hidden="true">
      <g strokeWidth="9" strokeLinecap="round">
        <path stroke="#e64a41" d="M-90 480 275 115Q290 100 311 100H517Q555 100 555 62V-220" />
        <path stroke="#1474d5" d="M-72 480 284 124Q295 113 311 113H595Q615 113 630 128L982 480" />
        <path stroke="#008b6a" d="M382 -220V148Q382 167 396 181L665 450" />
        <path stroke="#f5a619" d="M-1 -220 252 33Q264 45 281 45H430Q450 45 465 60L575 170Q589 184 609 184H2800" />
        <path stroke="#8855bd" d="M72 480 328 224Q342 210 362 210H482Q501 210 515 196L570 141Q585 126 606 126H2800" />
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
        <circle cx="555" cy="55" r="7" />
        <circle cx="555" cy="14" r="7" />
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
  const keywords = [zone.name, zone.anchorCity, zone.id, aliases[zone.id]?.aliases, ...networks.map((n) => n.name)];
  return (
    <li data-search={normalize(keywords.join(" "))} data-region={zone.id} data-default={mode}>
      <a href={"/map/" + zone.id + "/"}>
        <picture>
          <source media="(prefers-color-scheme: dark)" srcSet={thumbnail + "-dark.webp"} />
          <img alt="" loading="lazy" width="800" height="336" src={thumbnail + ".webp"} />
        </picture>
        <div className="caption">
          <div>
            <div className="regionName">
              <h3>{zone.name}</h3>
              {zone.anchorCity && <span>{zone.anchorCity}</span>}
            </div>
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
      <header className="banner">
        <div className="wrap">
          <Junction />
          <h1>
            <img src="/railmap.svg" width="84" height="84" alt="" />
            Railmap
          </h1>
          <nav aria-label="Railmap">
            <a href={repository} aria-label="Railmap on GitHub" title="GitHub">
              {/* GitHub's mark-github-24 from Primer Octicons. See vendor/octicons/LICENSE. */}
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943" />
              </svg>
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
      </header>
      <main className="wrap directory" aria-labelledby="regions">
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
