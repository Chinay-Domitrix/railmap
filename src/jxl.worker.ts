// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Only a current-view JPEG XL download loads this worker and its encoder. */
import wasmURL from "../vendor/libjxl/encoder.wasm?url";
import { encodeJxl } from "./jxl";

self.onmessage = async ({ data }: MessageEvent<ImageData>) => {
  try {
    const response = await fetch(wasmURL);
    if (!response.ok) throw new Error("JPEG XL encoder unavailable");
    const module = await WebAssembly.compile(await response.arrayBuffer());
    const { buffer } = encodeJxl(module, data.data, data.width, data.height);
    self.postMessage(buffer, { transfer: [buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
