#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

# Reproduce the checked-in codec on Linux x86-64. Neither the SDK nor the
# reference sources are fetched during a normal site build.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .local
work="$(mktemp -d "$PWD/.local/libjxl.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT

# libjxl v0.13.0 and the official WASI SDK 35 Linux distribution.
revision=5a7da83447212fe4900fc29ce97430b881caa67e
sdk=wasi-sdk-35.0-x86_64-linux.tar.gz
fetch_archive() {
  local url="$1" checksum="$2" directory="$3"
  curl --fail --silent --show-error --location --proto '=https' "$url" -o "$work/$directory.tar.gz"
  printf '%s  %s\n' "$checksum" "$work/$directory.tar.gz" | sha256sum --check
  mkdir "$work/$directory"
  tar --extract --gzip --file "$work/$directory.tar.gz" --strip-components=1 --directory "$work/$directory"
}

fetch_archive "https://codeload.github.com/libjxl/libjxl/tar.gz/$revision" \
  a914d80c4da5ad453e3c8232486298bec0442bf8a16ff855a2d3c7936125c0ea libjxl
fetch_archive "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-35/$sdk" \
  92848e3c1e3ba924d88489232ab916af7e7ff143ae9dd5f0e437ee0ba4e88d72 sdk

# The standalone target accepts raw pixels. It excludes image parsers,
# file I/O, threading, the decoder, and the general-purpose encoder.
(
  cd "$work/libjxl"
  "$work/sdk/bin/clang++" -std=c++17 -O3 -DNDEBUG -DFJXL_STANDALONE=1 \
    -fno-exceptions -fno-rtti -flto -I. -mexec-model=reactor \
    -Wl,--strip-all,--export=JxlFastLosslessEncode,--export=malloc,--export=free,-z,stack-size=1048576,--max-memory=2147483648 \
    lib/jxl/enc_fast_lossless.cc -o "$work/encoder.wasm"
)

# Never silently replace a pin. A version update requires an explicit review
# of the new digest, the corresponding source and all applicable licenses.
sha256sum "$work/encoder.wasm"
cmp "$work/libjxl/LICENSE" vendor/libjxl/LICENSE
printf '%s  %s\n' "$(cut -d' ' -f1 vendor/libjxl/encoder.sha256)" "$work/encoder.wasm" | sha256sum --check
install -m 644 "$work/encoder.wasm" vendor/libjxl/encoder.wasm
