// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/**
 * Build the static Worker directory in dependency order. Vite first
 * creates the browser bundle and HTML shell. The server build runs once
 * under Node to populate that shell and write the SVGs. Measurement must
 * follow generation because it amends the catalogs using the final font.
 * Finally render the full-network downloads from those same vectors.
 */
import { build } from "vite";
import { mkdir, copyFile, readFile, writeFile, readdir } from "node:fs/promises";
// Only deploy the compiled sheets, controls and runtime assets.
await build({ publicDir: false });
await mkdir("dist", { recursive: true });
for (const f of ["railmap.svg", "_headers"]) await copyFile("public/" + f, "dist/" + f);
await build({
  publicDir: false,
  build: { ssr: "scripts/generate.tsx", outDir: ".generated", emptyOutDir: true }
});
await import("../.generated/generate.js");
await copyFile("LICENSE.md", "dist/LICENSE.txt");
await copyFile("NOTICE.md", "dist/NOTICE.txt");
await copyFile("node_modules/@fontsource-variable/inter/LICENSE", "dist/Inter-LICENSE.txt");
await copyFile("node_modules/dompurify/LICENSE", "dist/DOMPurify-LICENSE.txt");
await copyFile("vendor/libjxl/LICENSE", "dist/libjxl-LICENSE.txt");
await copyFile("vendor/libjxl/RUNTIME.txt", "dist/libjxl-RUNTIME.txt");
await import("./measure.mjs");
await import("./downloads.mjs");

// ExportMap imports this data URL only for a full-network JXL request.
// Keep the file name in sync with its zone, projection and download suffix.
for (const name of await readdir("dist/downloads")) {
  if (!name.endsWith(".jxl")) continue;
  const bytes = await readFile("dist/downloads/" + name);
  await writeFile(
    "dist/zones/" + name.slice(0, -4) + "-download.js",
    `export default "data:image/jxl;base64,${bytes.toString("base64")}"`
  );
}
