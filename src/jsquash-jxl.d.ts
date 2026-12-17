// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/// <reference types="@jsquash/jxl/emscripten-types" />

// The low-level encoder uses this namespace without loading its declarations.
// jxl_enc.js also reads wasmBinary at startup, but jSquash 1.3 declares it
// only on the initialized module. Reuse its type for the worker's input.
declare namespace EmscriptenWasm {
  interface ModuleOpts {
    wasmBinary?: Module["wasmBinary"];
  }
}
