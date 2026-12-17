// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** The renderer emits a small, static subset of SVG. Keep downloaded artwork
 * inert until it has passed the same policy for sheets and line overlays.
 * Use a private instance so these map-specific rules cannot affect other UI. */
import createDOMPurify from "dompurify";

const purifier = createDOMPurify(window);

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

/** Return nodes directly. Serializing and reparsing the sanitized fragment
 * could change how the browser interprets namespace boundaries. */
export function parseMapSvg(source: string) {
  const fragment = purifier.sanitize(source, {
    RETURN_DOM_FRAGMENT: true,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_TAGS: [
      "svg",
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
      "xmlns",
      "id",
      "role",
      "aria-label",
      "viewBox",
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
      "data-sheet",
      "data-st"
    ]
  });
  const svg = fragment?.querySelector("svg");
  if (!svg) throw Error("Missing SVG drawing");
  return svg;
}
