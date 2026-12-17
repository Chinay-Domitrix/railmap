// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Only a current-view JPEG XL download loads this worker and its encoder. */
import initEncoder from "../vendor/libjxl/encoder.wasm?init";
import { encodeJxl } from "./jxl";

self.onmessage = async ({ data }: MessageEvent<ImageData>) => {
  try {
    const { buffer } = await encodeJxl(initEncoder, data.data, data.width, data.height);
    self.postMessage(buffer, { transfer: [buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
