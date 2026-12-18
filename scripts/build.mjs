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
import { readFileSync } from "node:fs";
import { mkdir, copyFile, readFile, writeFile, readdir } from "node:fs/promises";
// Keep the single stylesheet out of lazy imports. Otherwise opening the
// exporter would load the same CSS (and its web font) a second time.
await build({ publicDir: false, build: { cssCodeSplit: false } });
// The app has one page. Inline its compiled styles so the first paint needs
// only the document request. Vite has already resolved the hashed font URL.
const shell = await readFile("dist/index.html", "utf8");
const styled = shell.replace(/<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+\.css)">/g, (_, path) => {
  const css = readFileSync("dist" + path, "utf8");
  return `<style>${css}</style>`;
});
// Every entry point needs the controls. Let the HTML parser start the
// download alongside the viewer, without waiting for its dynamic import.
const [controls] = (await readdir("dist/assets")).filter((name) => /^ui-[\w-]+\.js$/.test(name));
const preload = `<link rel="modulepreload" crossorigin href="/assets/${controls}"/>`;
await writeFile("dist/index.html", styled.replace("</head>", preload + "</head>"));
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
