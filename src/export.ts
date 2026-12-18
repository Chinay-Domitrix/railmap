// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Save a filtered viewport. Clone the settled SVG, remove hit targets and
 * embed Inter so the file works without the site. Only this optional download
 * path rasterizes in the browser. Full-network files are compiled separately.
 */
import fontURL from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import night from "./dark-map.css?raw";
import { footer, osmAttribution } from "./key";
import { esc, type Camera, type View, type ZoneData } from "./geo";

/** Live map references for the current view. Wait for Viewer.ready() before reading the sheet. */
export type Snapshot = { map: HTMLElement; cam: Camera; data: ZoneData; view: View };

/** File extensions shared by the export form, MIME types and prebuilt download names. */
export type Format = "svg" | "png" | "jxl" | "jpeg";
async function font() {
  const response = await fetch(fontURL);
  if (!response.ok) throw Error("Font unavailable");
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return "data:font/woff2;base64," + btoa(binary);
}

/**
 * Clone the viewport and optional key into a standalone SVG. Drop hidden layers and hit paths
 * from the clone only, preserving the selected service, pin and current viewBox.
 */
async function vector(ctx: Snapshot, key: boolean) {
  const { cam, map, data } = ctx;
  const root = map.querySelector("svg")!.cloneNode(true) as SVGSVGElement;
  const extra = key ? footer(ctx) : { height: 0, content: data.zone.openStreetMap ? osmAttribution(cam.height) : "" };
  const height = cam.height + extra.height;
  const width = cam.width;
  root.querySelector("#targets")?.remove();
  root.removeAttribute("xmlns");
  root.setAttribute("overflow", "hidden");
  for (const node of root.querySelectorAll('[display="none"]')) node.remove();
  for (const node of [root, ...root.querySelectorAll("[data-net]")]) {
    for (const attr of node.getAttributeNames()) if (attr.startsWith("data-")) node.removeAttribute(attr);
  }
  // Freeze the selected palette even when the file opens on another device.
  const dark = document.documentElement.dataset.theme === "dark";
  const style = `<style>${dark ? night : ""}@font-face{font-family:Inter;font-style:normal;font-weight:100 900;src:url(${await font()}) format('woff2')}</style>`;
  const svg = `<svg data-theme="${dark ? "dark" : "light"}" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Inter,Arial,sans-serif"><title>${esc(data.zone.name)} passenger rail</title><desc>Railmap · ${esc(data.rail.date)} · Simplified passenger service corridors${data.zone.id === "ny" ? " · Newark AirTrain © OpenStreetMap contributors, openstreetmap.org/copyright" : ""}</desc>${style}<rect width="100%" height="100%" fill="#e9eef1"/>${root.outerHTML}${extra.content}</svg>`;
  return { blob: new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), width, height };
}

/** Transfer RGBA pixels to a one-shot encoder. The caller relinquishes the input buffer. */
async function jxl(pixels: ImageData) {
  const worker = new Worker(new URL("./jxl.worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise<Blob>((resolve, reject) => {
      worker.onmessage = ({ data }) =>
        data instanceof ArrayBuffer ? resolve(new Blob([data], { type: "image/jxl" })) : reject(Error(data.error));
      worker.onerror = (e) => reject(Error(e.message));
      worker.postMessage(pixels, [pixels.data.buffer]);
    });
  } finally {
    worker.terminate();
  }
}

/**
 * Export a filtered viewport from the same self-contained SVG in every format.
 * The multiplier scales each raster dimension. Only JPEG uses the quality
 * percentage. JPEG XL always receives the original RGBA pixels for lossless
 * encoding. Full-network downloads bypass this module.
 */
export async function encode(ctx: Snapshot, format: Format, key: boolean, multiplier: number, quality: number) {
  const { blob, width, height } = await vector(ctx, key);
  if (format === "svg") return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width * multiplier;
    canvas.height = height * multiplier;
    const draw = canvas.getContext("2d", { alpha: false })!;
    draw.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (format === "jxl") return jxl(draw.getImageData(0, 0, canvas.width, canvas.height));
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error("Could not create image"))), "image/" + format, quality / 100)
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
