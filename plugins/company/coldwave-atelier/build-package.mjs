import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, copyFile, readdir } from "node:fs/promises";
import path from "node:path";

const here = import.meta.dirname,
  repo = path.resolve(here, "../../..");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const component = path.join(here, "dist/plugin.wasm");
async function files(root, base = root) {
  const out = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...(await files(file, base)));
    else if (entry.isFile()) out.push({ file: path.relative(repo, file), sha256: sha(await readFile(file)) });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}
const inputs = [
  ...(await files(path.join(here, "src"))).filter((entry) => entry.file.endsWith(".rs")),
  ...(await files(path.join(here, "templates"))),
  ...(await files(path.join(here, "locales"))),
  ...(await files(path.join(repo, "sdk/rust/openidea-plugin/src"))),
  ...(await files(path.join(repo, "sdk/rust/openidea-plugin/wit"))),
  ...(await files(path.join(repo, "wit"))),
];
for (const file of [
  path.join(here, "Cargo.toml"),
  path.join(here, "Cargo.lock"),
  path.join(here, "build-package.mjs"),
  path.join(repo, "sdk/rust/openidea-plugin/Cargo.toml"),
])
  inputs.push({ file: path.relative(repo, file), sha256: sha(await readFile(file)) });
inputs.sort((a, b) => a.file.localeCompare(b.file));
const assets = [...(await files(path.join(here, "schemas"))), ...(await files(path.join(here, "languages")))];
for (const file of ["plugin.toml", "icon.svg"])
  assets.push({ file: path.relative(repo, path.join(here, file)), sha256: sha(await readFile(path.join(here, file))) });
assets.sort((a, b) => a.file.localeCompare(b.file));
async function checkComponent() {
  const receipt = JSON.parse(await readFile(path.join(here, "dist/provenance.json"), "utf8"));
  if (
    receipt.wasm.sha256 !== sha(await readFile(component)) ||
    JSON.stringify(receipt.wasm.inputs) !== JSON.stringify(inputs)
  )
    throw new Error("Atelier component is stale; rebuild this source");
  return receipt;
}
if (process.argv.includes("--check")) {
  const receipt = await checkComponent();
  if (JSON.stringify(receipt.assets) !== JSON.stringify(assets)) throw new Error("Atelier package assets changed");
  const bytes = await readFile(path.join(here, "web/bundle-manifest.json"));
  if (receipt.renderer.manifestSha256 !== sha(bytes)) throw new Error("Atelier renderer receipt is stale");
  const manifest = JSON.parse(bytes);
  for (const [name, digest] of Object.entries(manifest.inputs))
    if (sha(await readFile(path.resolve(here, "web-src", name))) !== digest)
      throw new Error(`Atelier renderer source changed: ${name}`);
  for (const asset of manifest.assets)
    if (sha(await readFile(path.join(here, "web", asset.file))) !== asset.sha256)
      throw new Error(`Atelier renderer output changed: ${asset.file}`);
  console.log("Atelier component, renderer outputs and source fingerprints match");
} else {
  const rendererOnly = process.argv.includes("--renderer-only");
  if (rendererOnly) await checkComponent();
  else
    execFileSync(
      "cargo",
      ["build", "--manifest-path", path.join(here, "Cargo.toml"), "--release", "--target", "wasm32-wasip2"],
      { stdio: "inherit" },
    );
  execFileSync(process.execPath, [path.join(here, "web-src/build.mjs")], {
    cwd: path.join(here, "web-src"),
    stdio: "inherit",
  });
  await mkdir(path.join(here, "dist"), { recursive: true });
  if (!rendererOnly)
    await copyFile(path.join(here, "target/wasm32-wasip2/release/coldwave_atelier_plugin.wasm"), component);
  const wasm = await readFile(component),
    renderer = await readFile(path.join(here, "web/bundle-manifest.json"));
  const receipt = {
    schemaVersion: 1,
    package: "coldwave.atelier",
    builtAt: new Date().toISOString(),
    wasm: { bytes: wasm.length, sha256: sha(wasm), inputs },
    assets,
    renderer: { manifestSha256: sha(renderer) },
  };
  await writeFile(path.join(here, "dist/provenance.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify({ package: receipt.package, wasmBytes: wasm.length, wasmSha256: receipt.wasm.sha256 }));
}
