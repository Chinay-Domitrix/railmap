// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Both sanitizers accept the same drawing vocabulary. The compiler emits
 * paths directly, so no downloaded file needs links or embedded resources.
 * Keep the SVG namespace and mixed-case SVG names intact in both parsers.
 */
const svgNS = "http://www.w3.org/2000/svg";
const elements = [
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
  "filter",
  "feGaussianBlur"
];
const attributes = [
  "id",
  "width",
  "height",
  "transform",
  "x",
  "y",
  "r",
  "rx",
  "d",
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
];

// TypeScript's DOM library includes Sanitizer but omits Element.setHTML.
// Keep the capability check local to the drawing, including older browsers.
type Drawing = SVGSVGElement & {
  setHTML?: (html: string, options: { sanitizer: Sanitizer }) => void;
};

const sanitizer =
  typeof Sanitizer === "function"
    ? new Sanitizer({
        elements: elements.map((name) => ({ name, namespace: svgNS })),
        attributes,
        // Allow only the data attributes listed above, including station IDs.
        dataAttributes: false,
        comments: false
      })
    : undefined;

/** Load the compatibility parser only for browsers without safe setHTML.
 * Supplying nodes keeps the untrusted root and nested SVG documents out
 * of the result. No global hooks or mutable sanitizer options are needed.
 */
async function fallback(root: SVGSVGElement) {
  const { default: purifier } = await import("dompurify");
  const graphics = root.ownerDocument.createDocumentFragment();
  graphics.append(...root.childNodes);
  return purifier.sanitize(graphics, {
    NAMESPACE: svgNS,
    ALLOWED_NAMESPACES: [svgNS],
    RETURN_DOM_FRAGMENT: true,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_TAGS: elements,
    ALLOWED_ATTR: attributes
  });
}

// A permitted attribute can still refer to another document. Restrict
// paint and effects to the compiler's palette and local definitions. Only
// renderer IDs may enter the page, where other names could shadow UI APIs.
const paint = /^(?:#[a-f0-9]{3,8}|white|transparent|none)$/i;
const allowedValues = new Map([
  ["id", /^(?:coverage|zoneBoundary|paper|paperBlur|feather|surround|unmapped|targets|level-[0-9]+)$/],
  ["fill", paint],
  ["stroke", paint],
  ["filter", /^url\(#(?:paperBlur|feather|unmapped)\)$/],
  ["mask", /^url\(#surround\)$/],
  ["clip-path", /^url\(#coverage\)$/]
]);

/**
 * Validate the XML envelope before the HTML parser can repair a truncated
 * download. Create a fresh root and sanitize only its children in SVG
 * context so a nested SVG cannot introduce another document. Keep it
 * detached until all attribute values have passed the shared policy.
 */
export async function parseMapSvg(source: string) {
  const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  if (!(root instanceof SVGSVGElement)) throw Error("Missing SVG drawing");
  const svg: Drawing = document.createElementNS(svgNS, "svg");
  let graphics: SVGSVGElement | DocumentFragment | null = svg;
  if (sanitizer && typeof svg.setHTML === "function") {
    svg.setHTML(root.innerHTML, { sanitizer });
  } else {
    graphics = await fallback(root);
  }
  if (!graphics?.firstElementChild) throw Error("Empty SVG drawing");
  if (graphics !== svg) svg.append(graphics);
  for (const [name, allowed] of allowedValues) {
    for (const node of svg.querySelectorAll(`[${name}]`)) {
      if (!allowed.test(node.getAttribute(name)!)) node.removeAttribute(name);
    }
  }
  svg.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns", svgNS);
  for (const name of ["data-sheet", "width", "height", "viewBox", "font-family", "role", "aria-label"]) {
    const value = root.getAttribute(name);
    if (value !== null) svg.setAttribute(name, value);
  }
  return svg;
}
