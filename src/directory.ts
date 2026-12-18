// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Enhance the static links in place. A failed script or thumbnail request
 * must never prevent a visitor from opening a regional map. */
import { normalize } from "./search";

const search = document.querySelector<HTMLInputElement>("#search")!;
const appearance = document.querySelector<HTMLSelectElement>("#appearance")!;
const cards = [...document.querySelectorAll<HTMLLIElement>("[data-region]")];
const views = document.querySelectorAll<HTMLInputElement>('[name="view"]');
const root = document.documentElement;
const count = document.getElementById("count")!;
const empty = document.getElementById("empty")!;

function filter() {
  const term = normalize(search.value);
  let matches = 0;
  for (const card of cards) {
    card.hidden = !card.dataset.search!.includes(term);
    if (!card.hidden) matches++;
  }
  count.textContent = String(matches);
  empty.hidden = matches > 0;
}

search.addEventListener("input", filter);
document.getElementById("clear")!.addEventListener("click", () => {
  search.value = "";
  filter();
  search.focus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && event.target !== search && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    search.focus();
  }
});

/** A media query follows the OS unless the visitor has selected a fixed
 * theme. Use the same preference and palettes as the full-size viewer. */
function updatePictures() {
  const media = { system: "(prefers-color-scheme: dark)", dark: "all", light: "not all" }[appearance.value]!;
  for (const source of document.querySelectorAll("picture source")) source.setAttribute("media", media);
}

appearance.value = root.dataset.appearance || "system";
appearance.addEventListener("change", () => {
  root.dataset.appearance = appearance.value;
  updatePictures();
  try {
    localStorage.setItem("railmap.appearance", appearance.value);
  } catch {
    // Still apply the selected theme for this visit.
  }
});

/** Keep the choice in the directory history entry. Back can then restore
 * the projection without adding an entry for each radio button press. */
function setView(geographic: boolean) {
  for (const radio of views) radio.checked = (radio.value === "geographic") === geographic;
  for (const card of cards) {
    const mode = geographic ? "geographic" : card.dataset.default;
    const region = card.dataset.region;
    const base = "/zones/" + region + "-" + mode + "-card";
    card.querySelector("a")!.href = "/map/" + region + "/" + (geographic ? "#view=geographic" : "");
    card.querySelector("source")!.srcset = base + "-dark.webp";
    card.querySelector("img")!.src = base + ".webp";
  }
}

for (const radio of views) {
  radio.addEventListener("change", () => {
    const url = new URL(location.href);
    if (radio.value === "geographic") url.searchParams.set("view", radio.value);
    else url.searchParams.delete("view");
    history.replaceState(null, "", url);
    setView(radio.value === "geographic");
  });
}

updatePictures();
setView(new URLSearchParams(location.search).get("view") === "geographic");
filter();
