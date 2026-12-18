/**
 * The packages built into the app, with their licences: `target/bundled-notices/PACKAGES.md`,
 * written by `pnpm release:build` before it builds, put in the app's resources beside
 * `THIRD_PARTY_LICENSES.md` and shown under About › Acknowledgements. Most of these licences
 * (MIT, Apache-2.0, BSD) ask that their notice travels with every copy of a program built from
 * them.
 *
 * The Rust crates are those cargo builds into the program (`cargo metadata` for this machine,
 * walked from the app along normal dependencies, leaving out what only runs while compiling:
 * build scripts' dependencies, procedural macros); the npm packages are the frontend's
 * production dependencies (`pnpm licenses list --prod`). Each licence file of each (LICENSE*,
 * LICENCE*, COPYING*, NOTICE*) is copied whole, once for all the packages whose file reads the same.
 * `node scripts/release-notices.ts` writes it alone.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

export interface Package {
  kind: "crate" | "npm";
  name: string;
  version: string;
  license: string;
  /** The folder its licence files are in. */
  dir: string;
}

interface Metadata {
  packages: {
    id: string;
    name: string;
    version: string;
    license: string | null;
    manifest_path: string;
    targets: { kind: string[] }[];
  }[];
  workspace_members: string[];
  resolve: {
    root: string | null;
    nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[];
  };
}

/** The crates built into the program `metadata.resolve.root` names, the workspace's own left out. */
export function crates(metadata: Metadata): Package[] {
  const byId = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const ours = new Set(metadata.workspace_members);
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const dep of nodes.get(id)?.deps ?? []) {
      const macro = byId.get(dep.pkg)?.targets.every((t) => t.kind.includes("proc-macro"));
      if (!macro && dep.dep_kinds.some((k) => k.kind === null)) walk(dep.pkg);
    }
  };
  if (!metadata.resolve.root) throw new Error("cargo metadata names no root package");
  walk(metadata.resolve.root);
  return [...seen]
    .filter((id) => !ours.has(id))
    .map((id) => byId.get(id)!)
    .map((p) => ({
      kind: "crate" as const,
      name: p.name,
      version: p.version,
      license: p.license ?? "not stated",
      dir: dirname(p.manifest_path),
    }));
}

/** The production packages `pnpm licenses list --prod --json` names. */
export function npmPackages(
  listed: Record<string, { name: string; versions: string[]; paths: string[]; license?: string }[]>,
): Package[] {
  return Object.entries(listed).flatMap(([license, packages]) =>
    packages.flatMap((p) =>
      p.versions.map((version, i) => ({
        kind: "npm" as const,
        name: p.name,
        version,
        license: p.license ?? license,
        dir: p.paths[i] ?? p.paths[0] ?? "",
      })),
    ),
  );
}

/** A package's licence files, by name, read from its folder. */
function licenceFiles(dir: string): { file: string; text: string }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^(licen[cs]e|copying|notice)/i.test(name) && statSync(join(dir, name)).isFile())
    .sort()
    .map((file) => ({ file, text: readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n").trimEnd() }));
}

/** The text of PACKAGES.md for `packages`: the list, then each licence text once with whose it is. */
export function noticesText(packages: Package[], read = licenceFiles): string {
  const sorted = [...packages].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
  const texts = new Map<string, { text: string; whose: string[] }>();
  const without: string[] = [];
  for (const p of sorted) {
    const files = read(p.dir);
    if (!files.length) without.push(`${p.name} ${p.version}`);
    for (const { file, text } of files) {
      const key = createHash("sha256").update(text).digest("hex");
      const entry = texts.get(key) ?? { text, whose: [] };
      entry.whose.push(`${p.name} ${p.version} (${file})`);
      texts.set(key, entry);
    }
  }
  const list = (kind: Package["kind"]) =>
    sorted.filter((p) => p.kind === kind).map((p) => `- ${p.name} ${p.version}: ${p.license}`);
  const rust = list("crate");
  const npm = list("npm");
  return [
    "# Packages built into Coldwave",
    "",
    "Every Rust crate and npm package the app is built from, with its licence. The text of each licence file follows, once for all the packages whose file reads the same.",
    "",
    `## Rust crates (${rust.length})`,
    "",
    ...rust,
    "",
    `## npm packages (${npm.length})`,
    "",
    ...npm,
    "",
    ...(without.length
      ? ["## Packages with no licence file of their own (their licence is named above)", "", without.join(", "), ""]
      : []),
    "## Licence texts",
    "",
    ...[...texts.values()].flatMap(({ text, whose }) => [`### ${whose.join(", ")}`, "", "```text", text, "```", ""]),
  ].join("\n");
}

function json<T>(command: string, args: string[]): T {
  const done = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${done.stderr.trim()}`);
  return JSON.parse(done.stdout) as T;
}

/** Writes target/bundled-notices/PACKAGES.md for this machine's build; answers its path and counts. */
export function writeNotices(): { file: string; crates: number; npm: number } {
  const host = /host: (\S+)/.exec(spawnSync("cargo", ["-vV"], { encoding: "utf8" }).stdout)?.[1];
  if (!host) throw new Error("cargo -vV names no host");
  const metadata = json<Metadata>("cargo", [
    "metadata",
    "--offline",
    "--format-version",
    "1",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--filter-platform",
    host,
  ]);
  const rust = crates(metadata);
  const npm = npmPackages(json("pnpm", ["licenses", "list", "--prod", "--json"]));
  const file = join(root, "target/bundled-notices/PACKAGES.md");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, noticesText([...rust, ...npm]));
  return { file, crates: rust.length, npm: npm.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const wrote = writeNotices();
    console.log(`${wrote.file}: ${wrote.crates} crates and ${wrote.npm} npm packages`);
  } catch (error) {
    console.error(`release-notices: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
