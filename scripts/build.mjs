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
import { mkdir, copyFile, readFile, writeFile, readdir, unlink } from "node:fs/promises";

// Bundle the viewer and directory independently. The viewer inlines its
// entire stylesheet, so a lazy import of the exporter must not preload a
// second copy of that stylesheet and font. The directory has its own CSS.
await build({ publicDir: false, build: { cssCodeSplit: false } });
await build({ publicDir: false, build: { emptyOutDir: false, rolldownOptions: { input: "directory.html" } } });

async function styledPage(file) {
  const html = await readFile(file, "utf8");
  return html.replace(/<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+\.css)">/g, (_, path) => {
    const css = readFileSync("dist" + path, "utf8");
    return `<style>${css}</style>`;
  });
}
const styled = await styledPage("dist/index.html");
// Every map page needs the controls. Let the HTML parser start the
// download alongside the viewer, without waiting for its dynamic import.
const [controls] = (await readdir("dist/assets")).filter((name) => /^ui-[\w-]+\.js$/.test(name));
const preload = `<link id="controls-module" rel="modulepreload" crossorigin href="/assets/${controls}"/>`;
await writeFile("dist/index.html", styled.replace("</head>", preload + "</head>"));
await mkdir("dist", { recursive: true });
for (const f of ["railmap.svg", "_headers"]) await copyFile("public/" + f, "dist/" + f);
await build({
  publicDir: false,
  build: { ssr: "scripts/generate.tsx", outDir: ".generated", emptyOutDir: true }
});
const { directory, regionIds } = await import("../.generated/generate.js");
const home = await styledPage("dist/directory.html");
await writeFile(
  "dist/index.html",
  home.replace('["__regions__"]', JSON.stringify(regionIds)).replace("<!--directory-->", () => directory)
);
await unlink("dist/directory.html");
await copyFile("LICENSE.md", "dist/LICENSE.txt");
await copyFile("NOTICE.md", "dist/NOTICE.txt");
await copyFile("node_modules/@fontsource-variable/inter/LICENSE", "dist/Inter-LICENSE.txt");
await copyFile("node_modules/dompurify/LICENSE", "dist/DOMPurify-LICENSE.txt");
await copyFile("vendor/octicons/LICENSE", "dist/Octicons-LICENSE.txt");
await copyFile("vendor/libjxl/LICENSE", "dist/libjxl-LICENSE.txt");
await copyFile("vendor/libjxl/RUNTIME.txt", "dist/libjxl-RUNTIME.txt");
await import("./measure.mjs");
await import("./downloads.mjs");
