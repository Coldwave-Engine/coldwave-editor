import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, copyFile, readdir } from "node:fs/promises";
import path from "node:path";

const here = import.meta.dirname,
  repo = path.resolve(here, "../../.."),
  component = path.join(here, "dist/plugin.wasm");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function fingerprint(file) {
  return { file: path.relative(repo, file), sha256: sha(await readFile(file)) };
}
async function files(root) {
  const out = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...(await files(file)));
    else if (entry.isFile()) out.push(await fingerprint(file));
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}
const inputs = [
  ...(await files(path.join(here, "src"))),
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
  inputs.push(await fingerprint(file));
inputs.sort((a, b) => a.file.localeCompare(b.file));
const assets = [
  await fingerprint(path.join(here, "plugin.toml")),
  await fingerprint(path.join(here, "icon-theme.svg")),
  await fingerprint(path.join(here, "settings.schema.json")),
  ...(await files(path.join(here, "web"))),
  ...(await files(path.join(here, "locales"))),
].sort((a, b) => a.file.localeCompare(b.file));
const options = process.argv.slice(2);
if (options.some((option) => option !== "--check")) throw new Error("Usage: build-package.mjs [--check]");
if (options.includes("--check")) {
  const receipt = JSON.parse(await readFile(path.join(here, "dist/provenance.json"), "utf8"));
  const wasm = await readFile(component);
  if (
    receipt.schemaVersion !== 1 ||
    receipt.package !== "coldwave.brief" ||
    receipt.wasm.bytes !== wasm.length ||
    receipt.wasm.sha256 !== sha(wasm) ||
    JSON.stringify(receipt.wasm.inputs) !== JSON.stringify(inputs) ||
    JSON.stringify(receipt.assets) !== JSON.stringify(assets)
  )
    throw new Error("Brief package is stale; rebuild this source");
  console.log("Brief component, package assets and source fingerprints match");
} else {
  execFileSync(
    "cargo",
    ["build", "--locked", "--manifest-path", path.join(here, "Cargo.toml"), "--release", "--target", "wasm32-wasip2"],
    { stdio: "inherit" },
  );
  await mkdir(path.join(here, "dist"), { recursive: true });
  await copyFile(path.join(here, "target/wasm32-wasip2/release/coldwave_brief_plugin.wasm"), component);
  const wasm = await readFile(component);
  const receipt = {
    schemaVersion: 1,
    package: "coldwave.brief",
    builtAt: new Date().toISOString(),
    build: {
      rustc: execFileSync("rustc", ["--version"], { encoding: "utf8" }).trim(),
      cargo: execFileSync("cargo", ["--version"], { encoding: "utf8" }).trim(),
      target: "wasm32-wasip2",
      profile: "release",
      locked: true,
    },
    wasm: { bytes: wasm.length, sha256: sha(wasm), inputs },
    assets,
  };
  await writeFile(path.join(here, "dist/provenance.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify({ package: receipt.package, wasmBytes: wasm.length, wasmSha256: receipt.wasm.sha256 }));
}
