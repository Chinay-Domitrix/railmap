// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

// Rasterize once per release with the same SVG image engine used in browser
// exports. Cache by vector content so iterative UI changes are inexpensive.
import { chromium } from "@playwright/test";
import { readFile, writeFile, readdir, mkdir, copyFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { encodeJxl } from "../src/jxl.ts";

const folder = "dist/downloads/";
const cache = "node_modules/.cache/railmap/";
await mkdir(cache, { recursive: true });
const wasm = await readFile("vendor/libjxl/encoder.wasm");
const [expected] = (await readFile("vendor/libjxl/encoder.sha256", "utf8")).split(" ");
if (createHash("sha256").update(wasm).digest("hex") !== expected) {
  throw new Error("libjxl checksum mismatch. Reproduce the encoder with scripts/build-jxl.sh.");
}
const codec = await WebAssembly.compile(wasm);
const cacheKey = createHash("sha256")
  .update(wasm)
  .update(await readFile("src/jxl.ts"))
  .update(await readFile(new URL(import.meta.url)));
let browser;
try {
  for (const file of await readdir(folder)) {
    if (!file.endsWith(".svg")) continue;
    const vector = await readFile(folder + file);
    // The source SVG, encoder, binding and raster settings all affect the result.
    const digest = cacheKey.copy().update(vector).digest("hex");
    const formats = ["png", "jpeg", "jxl"];
    const target = (ext) => folder + file.slice(0, -3) + ext;
    try {
      await Promise.all(formats.map((ext) => copyFile(cache + digest + "." + ext, target(ext))));
      continue;
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
    browser ??= await chromium.launch();
    const page = await browser.newPage();
    const { png, jpeg, rgba, width, height } = await page.evaluate(async (base64) => {
      const img = new Image();
      img.src = "data:image/svg+xml;base64," + base64;
      await img.decode();
      const canvas = document.createElement("canvas");
      const width = (canvas.width = img.width),
        height = (canvas.height = img.height);
      const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      // A full poster exceeds the maximum JS string length in base64.
      // Compress scanline blocks as we read them to bound the transfer
      // and avoid a second full-size canvas allocation in Chromium.
      const stream = new CompressionStream("deflate");
      const writer = stream.writable.getWriter();
      const compressed = new Response(stream.readable).bytes();
      for (let y = 0; y < height; y += 128) {
        const block = ctx.getImageData(0, y, width, Math.min(128, height - y));
        await writer.write(block.data);
      }
      await writer.close();
      return {
        width,
        height,
        rgba: (await compressed).toBase64(),
        png: canvas.toDataURL().split(",")[1],
        jpeg: canvas.toDataURL("image/jpeg", 0.96).split(",")[1]
      };
    }, vector.toString("base64"));
    await page.close();
    // Encode the original canvas pixels, preserving the same image as
    // the PNG. JPEG's quantization must stay isolated to its own file.
    const jxl = await encodeJxl(
      (imports) => WebAssembly.instantiate(codec, imports),
      inflateSync(Buffer.from(rgba, "base64"), { maxOutputLength: width * height * 4 }),
      width,
      height
    );
    const files = { png: Buffer.from(png, "base64"), jpeg: Buffer.from(jpeg, "base64"), jxl };
    for (const ext of formats) {
      await writeFile(target(ext), files[ext]);
      await copyFile(target(ext), cache + digest + "." + ext);
    }
    console.log("Prebuilt", file, width, height);
  }
} finally {
  await browser?.close();
}
