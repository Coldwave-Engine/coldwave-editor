import { cooperativeSvgSource } from "./svg-export-build.mjs";
import { localLibraryMenuSource } from "./engine-chrome.mjs";
import { build } from "esbuild";
import { cp, mkdir, readFile, writeFile, readdir, rm, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { execFileSync } from "node:child_process";
execFileSync(
  process.execPath,
  [
    "--test",
    new URL("./engine-chrome.test.mjs", import.meta.url).pathname,
    new URL("./svg-export-build.test.mjs", import.meta.url).pathname,
  ],
  {
    stdio: "inherit",
  },
);
const here = import.meta.dirname;
const dist = path.join(here, ".build");
const published = path.join(here, "../web");
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
const result = await build({
  entryPoints: [path.join(here, "renderer.jsx")],
  outdir: dist,
  bundle: true,
  format: "esm",
  splitting: true,
  minify: true,
  metafile: true,
  plugins: [
    {
      name: "exclude-optional-mermaid",
      setup(build) {
        build.onResolve({ filter: /^@excalidraw\/mermaid-to-excalidraw$/ }, () => ({
          path: "unsupported-mermaid",
          namespace: "atelier-optional",
        }));
        build.onLoad({ filter: /.*/, namespace: "atelier-optional" }, () => ({
          contents:
            'export async function parseMermaidToExcalidraw(){throw new Error("Mermaid import is not available in Atelier");}',
          loader: "js",
        }));
        build.onLoad({ filter: /@excalidraw\/excalidraw\/dist\/prod\/index\.js$/ }, async ({ path: file }) => {
          const source = await readFile(file, "utf8");
          if (
            createHash("sha256").update(source).digest("hex") !==
            "6ed19fd70ef6ecbdafc47b66a405910c9a6e5982c72f2f4d3d94f37da8b6ad77"
          )
            throw new Error("Pinned Excalidraw entry changed; review optional-tool exclusion");
          const item =
            'Me(Ce.Item,{onSelect:()=>t.setOpenDialog({name:"ttd",tab:"mermaid"}),icon:Jl,"data-testid":"toolbar-embeddable",children:g("toolBar.mermaidToExcalidraw")})';
          if (source.split(item).length !== 2) throw new Error("Pinned Mermaid menu item changed");
          return { contents: localLibraryMenuSource(source).replace(item, "null"), loader: "js" };
        });
      },
    },
    {
      name: "offline-font-base",
      setup(build) {
        build.onLoad({ filter: /chunk-FX7ZIABN\.js$/ }, async ({ path: file }) => {
          const source = await readFile(file, "utf8");
          if (
            createHash("sha256").update(source).digest("hex") !==
            "5d42242a4c5c7d7b835d154c291b838e2f0fcdccd649c8b2fcbe05b3a7c2b346"
          )
            throw new Error("Pinned font chunk changed; review offline patch");
          const marker = /P\(jn,"ASSETS_FALLBACK_URL",[\s\S]*?\);var Xo=jn;/;
          if (!marker.test(source)) throw new Error("Offline patch target missing");
          const subsetCall = "return await qd(i,t)";
          if (source.split(subsetCall).length !== 2) throw new Error("Pinned font export adapter changed");
          return {
            contents: cooperativeSvgSource(source)
              .replace(marker, 'P(jn,"ASSETS_FALLBACK_URL",window.EXCALIDRAW_ASSET_PATH);var Xo=jn;')
              .replace(
                subsetCall,
                'return "data:font/woff2;base64,"+btoa(Array.from(new Uint8Array(i),e=>String.fromCharCode(e)).join(""))',
              ),
            loader: "js",
          };
        });
      },
    },
  ],
  conditions: ["production"],
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".woff2": "file", ".wasm": "file" },
  target: ["safari16"],
  legalComments: "linked",
});
const fontRoot = path.join(here, "node_modules/@excalidraw/excalidraw/dist/prod/fonts");
const fontInventory = JSON.parse(await readFile(path.join(here, "../notices/font-assets.json"), "utf8"));
for (const asset of fontInventory.files) {
  const bytes = await readFile(path.join(fontRoot, "..", asset.path));
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
    throw new Error(`Pinned font changed: ${asset.path}`);
}
for (const family of await readdir(fontRoot)) {
  if (family === "Liberation") continue; // Legacy bundled font license is unresolved; see ASSETS.md.
  await cp(path.join(fontRoot, family), path.join(dist, "fonts", family), { recursive: true });
}
await cp(path.join(here, "../icon.svg"), path.join(dist, "icon.svg"));
await cp(path.join(here, "../notices"), path.join(dist, "notices"), { recursive: true });
await writeFile(
  path.join(dist, "index.html"),
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Atelier</title><link rel="stylesheet" href="./renderer.css"><style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden}</style></head><body><div id="root"></div><script>window.EXCALIDRAW_ASSET_PATH = new URL("./", location.href).href;</script><script type="module" src="./renderer.js"></script></body></html>',
);
const packages = new Map();
let dependencySources = { packages: [], unresolved: [] };
try {
  dependencySources = JSON.parse(await readFile(path.join(here, "../notices/dependency-sources.json"), "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const dependencyFallback = new Map(
  dependencySources.packages.map((entry) => [`${entry.name}@${entry.version}`, entry]),
);
for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.includes("node_modules")) continue;
  let root = path.dirname(path.resolve(input));
  let metadata;
  while (root !== path.dirname(root)) {
    try {
      metadata = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (metadata?.name) break;
    root = path.dirname(root);
  }
  if (!metadata?.name) throw new Error(`Missing package provenance for ${input}`);
  const packageKey = `${metadata.name}@${metadata.version}`;
  if (packages.has(packageKey)) continue;
  const notices = (await readdir(root)).filter((name) => /^(license|licence|notice|copying)([.\-_]|$)/i.test(name));
  const folder = path.join(dist, "notices/dependencies", packageKey.replace(/[^a-z0-9.-]/gi, "_"));
  await mkdir(folder, { recursive: true });
  for (const name of notices) await cp(path.join(root, name), path.join(folder, name), { recursive: true });
  const fallback = dependencyFallback.get(packageKey);
  for (const file of fallback?.files ?? []) {
    const source = path.resolve(here, "../notices", file.path);
    if (!source.startsWith(path.resolve(here, "../notices") + path.sep))
      throw new Error(`Invalid notice path ${file.path}`);
    const bytes = await readFile(source);
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256)
      throw new Error(`Notice hash changed: ${file.path}`);
    const name = `upstream-${path.basename(file.path)}`;
    await writeFile(path.join(folder, name), bytes);
    notices.push(name);
  }
  packages.set(packageKey, {
    name: metadata.name,
    version: metadata.version,
    license: metadata.license ?? fallback?.license,
    notices,
  });
}
await writeFile(path.join(dist, "notices/dependencies.json"), JSON.stringify([...packages.values()], null, 2));
const unresolvedNotices = [...packages.values()]
  .filter((entry) => !entry.notices.length)
  .map(({ name, version }) => ({ name, version }));
if (unresolvedNotices.length) throw new Error(JSON.stringify({ unresolvedDependencyNotices: unresolvedNotices }));
const assetHashes = [];
async function hashAssets(folder) {
  for (const item of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, item.name);
    if (item.isDirectory()) await hashAssets(file);
    else {
      const bytes = await readFile(file);
      assetHashes.push({
        file: path.relative(dist, file),
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
  }
}
await hashAssets(dist);
const outputs = [];
for (const [name, info] of Object.entries(result.metafile.outputs)) {
  const bytes = await readFile(path.resolve(name));
  outputs.push({
    file: path.basename(name),
    bytes: info.bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}
const inputs = {};
for (const name of [
  "package.json",
  "pnpm-lock.yaml",
  "build.mjs",
  "renderer.jsx",
  "renderer-adapter.mjs",
  "Chrome.jsx",
  "Chrome.module.css",
  "Home.jsx",
  "Home.module.css",
  "engine-chrome.mjs",
  "EngineChrome.module.css",
  "presentation.mjs",
  "image-gesture.mjs",
  "settle-gesture.mjs",
  "LibraryImport.jsx",
  "LibraryImport.module.css",
  "library-import.mjs",
  "library-controller.mjs",
  "font-readiness.mjs",
  "operation-errors.mjs",
  "transactions.mjs",
  "json-equal.mjs",
  "scene-normalization.mjs",
  "svg-export-build.mjs",
  "proposal-preview.mjs",
  "preview-svg.mjs",
  "tools.mjs",
  "plugin-client.mjs",
  "recovery-flow.mjs",
  "text.mjs",
  "Editor.module.css",
  "core.mjs",
  "ide-adapter.mjs",
]) {
  inputs[name] = createHash("sha256")
    .update(await readFile(path.join(here, name)))
    .digest("hex");
}
await writeFile(
  path.join(dist, "bundle-manifest.json"),
  JSON.stringify(
    {
      excalidraw: "0.18.0",
      runtimeNetwork: "blocked by host CSP",
      excludedFontFamilies: ["Liberation"],
      fontExport: "Full packaged WOFF2 bytes; no font subsetting worker or eval",
      excludedOptionalImports: ["@excalidraw/mermaid-to-excalidraw"],
      inputs,
      assets: assetHashes.sort((a, b) => a.file.localeCompare(b.file)),
      dependencies: [...packages.values()],
      unresolvedNotices,
      outputs,
    },
    null,
    2,
  ),
);
const previous = path.join(here, ".previous-web");
await rm(previous, { recursive: true, force: true });
let hadPrevious = false;
try {
  await rename(published, previous);
  hadPrevious = true;
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
try {
  await rename(dist, published);
} catch (error) {
  if (hadPrevious) await rename(previous, published);
  throw error;
}
await rm(previous, { recursive: true, force: true });
console.log(
  JSON.stringify({
    outputs: outputs.length,
    javascriptBytes: outputs.filter((o) => o.file.endsWith(".js")).reduce((n, o) => n + o.bytes, 0),
  }),
);
