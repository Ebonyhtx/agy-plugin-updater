import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const distDir = path.join(repoRoot, "dist");

await fs.mkdir(distDir, { recursive: true });

await build({
  entryPoints: [path.join(repoRoot, "src", "server.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: path.join(distDir, "mcp-server.mjs"),
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  minify: false,
  sourcemap: false,
});

const uiResult = await build({
  entryPoints: [path.join(repoRoot, "src", "ui.ts")],
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "iife",
  write: false,
  minify: true,
});

const bundledJs = uiResult.outputFiles[0].text;
const template = await fs.readFile(
  path.join(repoRoot, "src", "template.html"),
  "utf8",
);
const safeJs = bundledJs.replace(/<\/script>/gi, "<\\/script>");
const marker = "<!-- INLINE_SCRIPT -->";
const markerIdx = template.indexOf(marker);
if (markerIdx === -1) {
  throw new Error("Missing <!-- INLINE_SCRIPT --> marker in src/template.html");
}

// Slice concatenation avoids String.prototype.replace expanding `$&` / `` $` `` / `$'` inside bundled code.
const finalHtml =
  template.slice(0, markerIdx) +
  `<script>\n${safeJs}\n</script>` +
  template.slice(markerIdx + marker.length);

await fs.writeFile(path.join(distDir, "app.html"), finalHtml, "utf8");
console.log(`Built dist/mcp-server.mjs and dist/app.html in ${distDir}`);
