// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

import { defineConfig } from "vite";
export default defineConfig({
  build: {
    // Keep the release bundle free of test instrumentation and source maps.
    sourcemap: process.env.RAILMAP_COVERAGE === "1",
    minify: process.env.RAILMAP_COVERAGE === "1" ? false : undefined,
    rolldownOptions: {
      onwarn(warning, warn) {
        // This is a browser-only app. React Server Component boundaries are unused.
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes("use client")) return;
        warn(warning);
      }
    }
  }
});
