import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "dist");
const ROOT_FILES = [
  "index.html", "style.css", "app.js", "compressor.js",
  "tool-core.js", "tool-preview.js", "tool-xps.js", "tool-crypto.js",
  "tool-decrypt.js", "tool-pdf.js", "tool-convert.js",
  "tool-translate-ai.js", "tool-translate.js", "tool-smart.js",
  "tool-editor.js", "tool-ui.js",
];

await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(OUT, { recursive: true });
for (const file of ROOT_FILES) {
  await fs.access(path.join(ROOT, file));
  await fs.copyFile(path.join(ROOT, file), path.join(OUT, file));
}
for (const dir of ["vendor", "ai"]) {
  await fs.cp(path.join(ROOT, dir), path.join(OUT, dir), { recursive: true });
}
console.log(`Static app built at ${path.relative(ROOT, OUT)}; excluded docs/, tools/, test fixtures, and repository metadata.`);
