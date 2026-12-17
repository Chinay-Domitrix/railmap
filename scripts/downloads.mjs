// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

// Rasterize once per release with the same SVG image engine used in browser
// exports. Cache by vector content so iterative UI changes are inexpensive.
import { chromium } from "@playwright/test";
import { readFile, writeFile, readdir, mkdir, copyFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import createEncoder from "@jsquash/jxl/codec/enc/jxl_enc.js";
import { defaultOptions } from "@jsquash/jxl/meta.js";

const folder = "dist/downloads/";
const cache = "node_modules/.cache/railmap/";
await mkdir(cache, { recursive: true });
const codec = await createEncoder({
  wasmBinary: await readFile(new URL(import.meta.resolve("@jsquash/jxl/codec/enc/jxl_enc.wasm")))
});
let browser;
try {
  for (const file of await readdir(folder)) {
    if (!file.endsWith(".svg")) continue;
    const vector = await readFile(folder + file);
    // Include this script so changing quality or encoding options also
    // invalidates the cache. A partial hit rebuilds all three formats.
    const digest = createHash("sha256")
      .update(vector)
      .update(await readFile(new URL(import.meta.url)))
      .digest("hex");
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
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, width, height);
      return {
        width,
        height,
        rgba: new Uint8Array(pixels.data.buffer).toBase64(),
        png: canvas.toDataURL().split(",")[1],
        jpeg: canvas.toDataURL("image/jpeg", 0.92).split(",")[1]
      };
    }, vector.toString("base64"));
    await page.close();
    // Encode the original canvas pixels, preserving the same image as
    // the PNG. JPEG's quantization must stay isolated to its own file.
    const jxl = codec.encode(new Uint8ClampedArray(Buffer.from(rgba, "base64")), width, height, {
      ...defaultOptions,
      lossless: true,
      quality: 100,
      effort: 3
    });
    if (!jxl?.length) throw Error("Could not encode " + file);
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
