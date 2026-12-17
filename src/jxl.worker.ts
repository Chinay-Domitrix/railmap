// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Handle one custom JPEG XL export. export.ts transfers an ImageData buffer
 * here, then terminates this worker after receiving bytes or an error.
 * Full-network posters are encoded separately in scripts/downloads.mjs.
 */
import createEncoder from "@jsquash/jxl/codec/enc/jxl_enc.js";
import wasmURL from "@jsquash/jxl/codec/enc/jxl_enc.wasm?url&inline";
import { defaultOptions } from "@jsquash/jxl/meta.js";

// Use the single-threaded libjxl build. It requires no cross-origin isolation.
self.onmessage = async (e: MessageEvent<ImageData>) => {
  try {
    // Package the codec with the lazy worker so the browser never needs
    // a second binary asset request during a custom download.
    const wasmBinary = await (await fetch(wasmURL)).arrayBuffer();
    const codec = await createEncoder({ wasmBinary });
    const { width, height, data } = e.data;
    const bytes = codec.encode(data, width, height, {
      ...defaultOptions,
      lossless: true,
      quality: 100,
      effort: 4
    });
    if (!bytes?.length) throw Error("Encoding failed");
    // Copy the encoded range into a transferable buffer independent of
    // WebAssembly memory before the caller tears down this worker.
    const buffer = bytes.slice().buffer;
    self.postMessage(buffer, { transfer: [buffer] });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
