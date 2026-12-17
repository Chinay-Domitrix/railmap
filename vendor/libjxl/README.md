# Lossless JPEG XL encoder

Railmap uses the [standalone encoder from libjxl v0.13.0](https://github.com/libjxl/libjxl/blob/5a7da83447212fe4900fc29ce97430b881caa67e/lib/jxl/enc_fast_lossless.cc).
The [TypeScript binding](../../src/jxl.ts) passes raw 8-bit RGBA pixels to the same WebAssembly module
in Node and in a browser worker. The module contains no image decoder.

The WebAssembly heap grows on demand up to 2 GiB. A full network map needs about 512 MiB for the
input pixels alone, plus space for the encoder and its output. Only the build processes these large
maps. The browser loads the encoder for current-view JPEG XL downloads.

## Verify the binary

The normal site build checks [encoder.wasm](encoder.wasm) against [encoder.sha256](encoder.sha256).
To reproduce it on Linux x86-64, run this command from the repository root with Bash, curl, tar,
and GNU core utilities installed.

```sh
scripts/build-jxl.sh
```

The [build script](../../scripts/build-jxl.sh) downloads the pinned libjxl source and
[WASI SDK 35](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-35), verifies both archive
digests before extraction, and compiles the standalone encoder. It only installs the output if its
SHA-256 and the upstream license match the checked-in files.

## Update the encoder

1. Review [libjxl releases](https://github.com/libjxl/libjxl/releases) and security advisories. Check
   the arguments and ownership rules in `lib/jxl/enc_fast_lossless.h` against the TypeScript binding.
2. Update the script's source revision and archive digests using verified upstream releases. Check the
   [libjxl license](LICENSE) and [runtime notices](RUNTIME.txt) against the new sources and toolchain.
3. Build once to inspect the new digest. A changed binary fails the existing checksum check.
   After review, update `encoder.sha256` and run the script again to reproduce and install the module.
4. Run `pnpm build` and `pnpm test`. The export tests decode the full maps and a browser download in
   Chromium and compare every pixel with the corresponding PNG. Commit the binary, pins, notices,
   and updated source links together.
