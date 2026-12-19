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
  "data-borders",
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

/** Fingerprints only identify the compiler's exact serialization. They never
 * authorize markup. Every body still goes through a sanitizer and every
 * paint reference must pass the value policy below. */
async function matchesBuild(bytes: ArrayBuffer, expected?: string) {
  if (!expected || !crypto.subtle) return false;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest))) === expected;
}

/** A dense replacement can take several frames to parse and validate.
 * Return to the event loop between phases so input can supersede this
 * window. Keep the detached drawing private until all checks have passed. */
async function allowInput(signal: AbortSignal) {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  signal.throwIfAborted();
}

/** Parse just the root of a complete, matching sheet. For other inputs,
 * including service sprites, use the full XML parser to detect truncation
 * before the HTML parser can repair it. Never mount the received root. */
export async function parseMapSvg(bytes: ArrayBuffer | string, expected?: string, signal?: AbortSignal) {
  const svg: Drawing = document.createElementNS(svgNS, "svg");
  const source = typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes);
  const compiled =
    typeof bytes !== "string" &&
    sanitizer &&
    typeof svg.setHTML === "function" &&
    (await matchesBuild(bytes, expected));
  const start = source.indexOf(">") + 1;
  const envelope = compiled ? source.slice(0, start) + "</svg>" : source;
  const root = new DOMParser().parseFromString(envelope, "image/svg+xml").documentElement;
  if (!(root instanceof SVGSVGElement)) throw Error("Missing SVG drawing");
  if (signal) await allowInput(signal);
  let graphics: SVGSVGElement | DocumentFragment | null = svg;
  if (sanitizer && typeof svg.setHTML === "function") {
    svg.setHTML(compiled ? source.slice(start, -"</svg>".length) : root.innerHTML, { sanitizer });
  } else {
    graphics = await fallback(root);
  }
  if (!graphics?.firstElementChild) throw Error("Empty SVG drawing");
  if (graphics !== svg) svg.append(graphics);
  if (signal) await allowInput(signal);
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
  if (signal) await allowInput(signal);
  return svg;
}
