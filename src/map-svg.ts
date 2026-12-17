// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** The renderer emits a small, static subset of SVG. Keep downloaded artwork
 * inert until it has passed the same policy for sheets and line overlays.
 * Use a private instance so these map-specific rules cannot affect other UI. */
import createDOMPurify from "dompurify";

const purifier = createDOMPurify(window);
const svgNS = "http://www.w3.org/2000/svg";

// Only the geographic background reuses shapes. Never allow a use element
// to fetch another document or refer to arbitrary parts of the host page.
// Restrict paint servers as well, including CSS URLs in presentation attributes.
const paint = /^(?:#[a-f0-9]{3,8}|white|transparent|none)$/i;
const allowedValues = new Map([
  ["href", /^#(?:landscape|zoneBoundary)$/],
  ["fill", paint],
  ["stroke", paint],
  ["filter", /^url\(#(?:paperBlur|feather|unmapped)\)$/],
  ["mask", /^url\(#surround\)$/],
  ["clip-path", /^url\(#coverage\)$/]
]);
purifier.addHook("uponSanitizeAttribute", (_, attribute) => {
  const allowed = allowedValues.get(attribute.attrName);
  if (allowed) attribute.keepAttr = allowed.test(attribute.attrValue);
});

/** Read the envelope in a detached XML document. The viewer creates its
 * own root and imports only the sanitized graphics, never a downloaded SVG
 * element. Nested SVG documents and namespace changes are forbidden. */
export function parseMapSvg(source: string) {
  const xml = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = xml.documentElement;
  if (!(root instanceof SVGSVGElement)) throw Error("Missing SVG drawing");
  const graphics = xml.createDocumentFragment();
  graphics.append(...root.childNodes);
  const fragment = purifier.sanitize(graphics, {
    NAMESPACE: svgNS,
    ALLOWED_NAMESPACES: [svgNS],
    RETURN_DOM_FRAGMENT: true,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_TAGS: [
      "symbol",
      "g",
      "defs",
      "path",
      "circle",
      "rect",
      "text",
      "tspan",
      "clipPath",
      "mask",
      "use",
      "filter",
      "feGaussianBlur"
    ],
    ALLOWED_ATTR: [
      "id",
      "width",
      "height",
      "transform",
      "x",
      "y",
      "r",
      "rx",
      "d",
      "href",
      "clip-path",
      "fill",
      "fill-rule",
      "opacity",
      "filter",
      "filterUnits",
      "stdDeviation",
      "mask",
      "maskUnits",
      "stroke",
      "stroke-width",
      "stroke-linecap",
      "stroke-linejoin",
      "stroke-dasharray",
      "paint-order",
      "pathLength",
      "pointer-events",
      "dominant-baseline",
      "text-anchor",
      "font-family",
      "font-size",
      "font-weight",
      "letter-spacing",
      "data-caption",
      "data-context",
      "data-corridor",
      "data-label",
      "data-net",
      "data-route",
      "data-services",
      "data-st"
    ]
  });
  if (!fragment?.firstElementChild) throw Error("Empty SVG drawing");
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns", svgNS);
  for (const name of ["data-sheet", "width", "height", "viewBox", "font-family", "role", "aria-label"]) {
    const value = root.getAttribute(name);
    if (value !== null) svg.setAttribute(name, value);
  }
  svg.append(fragment);
  return svg;
}
