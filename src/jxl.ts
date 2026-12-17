// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * The standalone API in lib/jxl/enc_fast_lossless.h uses wasm32 pointers.
 * Keep one binding for both Node's poster build and the browser worker.
 * All addresses and byte counts below refer to the instance's linear memory.
 */
interface Encoder {
  memory: WebAssembly.Memory;
  _initialize(): void;
  malloc(bytes: number): number;
  free(pointer: number): void;
  JxlFastLosslessEncode(
    pixels: number,
    width: number,
    rowStride: number,
    height: number,
    channels: number,
    bitsPerChannel: number,
    bigEndian: number,
    effort: number,
    outputPointer: number,
    runnerContext: number,
    runner: number
  ): number;
}

/** Vite supplies the worker factory. Node reuses the verified module across posters. */
type Instantiate = (imports: WebAssembly.Imports) => Promise<WebAssembly.Instance>;

/** WASI uses random_get to initialize the stack guard. No files or streams are available. */
async function createEncoder(instantiate: Instantiate): Promise<Encoder> {
  const badDescriptor = () => 8; // WASI EBADF
  const instance = await instantiate({
    wasi_snapshot_preview1: {
      fd_close: badDescriptor,
      fd_seek: badDescriptor,
      fd_write: badDescriptor,
      random_get(address: number, size: number) {
        crypto.getRandomValues(new Uint8Array(codec.memory.buffer, address, size));
        return 0;
      }
    }
  });
  const codec = instance.exports as unknown as Encoder;
  codec._initialize();
  return codec;
}

/** Encode contiguous 8-bit RGBA in a fresh, memory-limited instance. */
export async function encodeJxl(
  instantiate: Instantiate,
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height * 4 !== rgba.byteLength
  ) {
    throw new RangeError("Invalid JPEG XL pixel dimensions");
  }
  const codec = await createEncoder(instantiate);
  // Reserve the first word for the output address returned by the C API.
  const slot = codec.malloc(4 + rgba.byteLength);
  if (!slot) throw new Error("Not enough memory for the JPEG XL input");
  let output = 0;
  try {
    const pixels = slot + 4;
    new Uint8Array(codec.memory.buffer, pixels, rgba.byteLength).set(rgba);
    // Four channels, eight bits each, native byte order, effort 3, sequential runner.
    const length = codec.JxlFastLosslessEncode(pixels, width, width * 4, height, 4, 8, 0, 3, slot, 0, 0);
    if (!length) throw new Error("JPEG XL encoding failed");
    // malloc inside the encoder can grow memory and detach previous views.
    const memory = codec.memory.buffer;
    output = new DataView(memory).getUint32(slot, true);
    if (!output || output + length > memory.byteLength) throw new Error("Invalid JPEG XL output range");
    return new Uint8Array(memory, output, length).slice();
  } finally {
    if (output) codec.free(output);
    codec.free(slot);
  }
}
