import { build } from "esbuild";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

const entrypoints = [
  {
    in: path.join(rootDir, "src", "mcp-server.ts"),
    out: path.join(distDir, "mcp-server.mjs"),
    banner: "#!/usr/bin/env node\n// agy-fast MCP Stdio Server (bundled zero-dependency ESM)\n",
    executable: true,
  },
  {
    in: path.join(rootDir, "src", "session-start.ts"),
    out: path.join(distDir, "session-start.mjs"),
    banner: "// agy-fast SessionStart Hook (bundled zero-dependency ESM)\n",
  },
  {
    in: path.join(rootDir, "src", "review-hook.ts"),
    out: path.join(distDir, "review-hook.mjs"),
    banner: "// agy-fast PreToolUse + PostToolUse + Stop Review Hook (bundled zero-dependency ESM)\n",
  },
  {
    in: path.join(rootDir, "src", "benchmark.ts"),
    out: path.join(distDir, "benchmark.mjs"),
    banner: "#!/usr/bin/env node\n// agy-fast Offline Transcript Benchmark CLI\n",
    executable: true,
  },
  {
    in: path.join(rootDir, "src", "updater.ts"),
    out: path.join(distDir, "updater.mjs"),
    banner: "#!/usr/bin/env node\n// agy-fast Background & CLI Auto-Updater (zero-dependency ESM)\n",
    executable: true,
  },
];

await fs.mkdir(distDir, { recursive: true });

for (const entry of entrypoints) {
  await build({
    entryPoints: [entry.in],
    outfile: entry.out,
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    minify: false,
    sourcemap: false,
    legalComments: "none",
    banner: { js: entry.banner },
  });
  if (entry.executable && process.platform !== "win32") {
    await fs.chmod(entry.out, 0o755);
  }
  const stat = await fs.stat(entry.out);
  const rel = path.relative(rootDir, entry.out);
  console.log(`Built ${rel} (${(stat.size / 1024).toFixed(1)} KB)`);
}

// Bundle the self-contained Review MCP App into a single CSP-safe HTML file.
const uiEntry = path.join(rootDir, "src", "ui", "review-app", "main.ts");
const uiCssPath = path.join(rootDir, "src", "ui", "review-app", "styles.css");
const uiHtmlOut = path.join(distDir, "review-app.html");

const uiJsResult = await build({
  entryPoints: [uiEntry],
  bundle: true,
  write: false,
  platform: "browser",
  target: "es2022",
  format: "esm",
  minify: true,
  sourcemap: false,
  legalComments: "none",
});

const uiJs = uiJsResult.outputFiles?.[0]?.text ?? "";
const uiCss = await fs.readFile(uiCssPath, "utf8");
// Escape closing tags so inline script/style blocks never terminate prematurely.
const safeJs = uiJs.replace(/<\/script/gi, "<\\/script");
const safeCss = uiCss.replace(/<\/style/gi, "<\\/style");

const htmlDoc = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>agy-fast Review</title>
<style>
${safeCss}
</style>
</head>
<body>
<div id="app"></div>
<script type="module">
${safeJs}
</script>
</body>
</html>
`;

await fs.writeFile(uiHtmlOut, htmlDoc, "utf8");
const uiStat = await fs.stat(uiHtmlOut);
console.log(`Built ${path.relative(rootDir, uiHtmlOut)} (${(uiStat.size / 1024).toFixed(1)} KB)`);

// Build the companion Sidecar backend + HTML so sidecar://agy-fast/review/ opens in 0ms.
const sidecarDir = path.join(rootDir, "sidecars", "review");
await fs.mkdir(sidecarDir, { recursive: true });
const sidecarMainOut = path.join(sidecarDir, "main.mjs");
await build({
  entryPoints: [path.join(rootDir, "src", "sidecar-review.ts")],
  outfile: sidecarMainOut,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  external: ["sidecar_sdk"],
  minify: false,
  sourcemap: false,
  legalComments: "none",
  banner: { js: "// agy-fast Review Sidecar Backend (bundled ESM; runtime provides sidecar_sdk)\n" },
});
const sidecarMainStat = await fs.stat(sidecarMainOut);
console.log(`Built ${path.relative(rootDir, sidecarMainOut)} (${(sidecarMainStat.size / 1024).toFixed(1)} KB)`);

const sidecarHtmlOut = path.join(sidecarDir, "review-sidecar.html");
const sidecarHtmlDoc = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>agy-fast Review</title>
<script src="/preload.js"></script>
<script>window.__AGY_REVIEW_MODE__ = "sidecar";</script>
<style>
${safeCss}
</style>
</head>
<body>
<div id="app"></div>
<script type="module">
${safeJs}
</script>
</body>
</html>
`;
await fs.writeFile(sidecarHtmlOut, sidecarHtmlDoc, "utf8");
const sidecarHtmlStat = await fs.stat(sidecarHtmlOut);
console.log(`Built ${path.relative(rootDir, sidecarHtmlOut)} (${(sidecarHtmlStat.size / 1024).toFixed(1)} KB)`);
