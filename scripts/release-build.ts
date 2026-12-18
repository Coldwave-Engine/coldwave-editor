/**
 * Builds the app a person installs, with the engine inside: `pnpm release:build`.
 *
 * The engine is found the way the gate finds it (`FROST_BIN`, else `git config verify.frost`,
 * else `frost` on PATH). When that `frost` stands in the engine's release folder, with
 * `players/` and `templates/` beside it, the whole folder goes into the app, so the
 * installed app can make, play and export a game with nothing else on the machine;
 * a bare `frost` goes in alone, and then exporting is not in the app. Either way it is
 * staged as target/bundled-engine/engine and src-tauri/tauri.release.conf.json puts it
 * in the app's resources, where `ide_engine::bundled_frost` looks. The result is signed
 * ad hoc: no certificate, no account, nothing notarized. The crates and packages built into the app
 * are listed with their licences in target/bundled-notices/PACKAGES.md (scripts/release-notices.ts),
 * which the app carries too. Beside the engine goes `engine.sha256`,
 * each of its files with its number, so the app can tell at launch that its engine is damaged.
 *
 * `--engine PATH` takes the engine from a release of it instead: the archive the engine's
 * `scripts/release` makes (`coldwave-VERSION-SYSTEM.tar.gz`, checked against the `.sha256`
 * beside it and unpacked into target/engine-release) or the folder it unpacks to, each of
 * its files checked against its `SHA256SUMS` before anything is built.
 *
 * `--stage-only` stages the engine and its numbers and builds nothing. `--automation` builds the same app with the automation bridge in it, to drive a packaged
 * app while checking it. Such a build is never handed out. `--hidden` (with `--automation`)
 * opens its windows hidden, with an identifier of its own, so a check on a shared machine shows
 * nothing on the screen, its own or anyone else's.
 * Other arguments go to the bundler (`--bundles app,dmg`, `--target …`), which prints where
 * the bundles are. Signing for other people is `pnpm release:sign` (scripts/release-sign.ts).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, delimiter, dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeNotices } from "./release-notices.ts";
import { lzmaImage } from "./release-sign.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const exe = process.platform === "win32" ? ".exe" : "";

function output(command: string, args: string[]): string | undefined {
  const done = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  return done.status === 0 ? done.stdout.trim() : undefined;
}

/** The SHA-256 of a file, in hex. */
function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * The `frost` of an engine release: `path` is the archive the engine's `scripts/release` makes,
 * with its `.sha256` beside it, or the folder it unpacks to. An archive is checked against its
 * sum and unpacked into `into`; the folder's every file is checked against its `SHA256SUMS`.
 */
export function engineRelease(path: string, into: string): string {
  let folder = path;
  if (statSync(path).isFile()) {
    const sumFile = `${path}.sha256`;
    if (!existsSync(sumFile)) throw new Error(`${path}: no ${basename(sumFile)} beside it to check it by`);
    const want = readFileSync(sumFile, "utf8").trim().split(/\s+/)[0];
    const have = sha256(path);
    if (want !== have) throw new Error(`${path}: its sum is ${have}, and ${basename(sumFile)} says ${want}`);
    rmSync(into, { recursive: true, force: true });
    mkdirSync(into, { recursive: true });
    const untar = spawnSync("tar", ["-xzf", path, "-C", into], { encoding: "utf8" });
    if (untar.status !== 0) throw new Error(`tar could not unpack ${path}: ${untar.stderr.trim()}`);
    const inside = readdirSync(into, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    if (inside.length !== 1) throw new Error(`${path}: one folder expected inside, found ${inside.length}`);
    folder = join(into, inside[0]!.name);
  }
  const sums = join(folder, "SHA256SUMS");
  if (!existsSync(sums)) throw new Error(`${folder}: no SHA256SUMS, so not a release of the engine`);
  for (const line of readFileSync(sums, "utf8").split("\n").filter(Boolean)) {
    const [want, name] = [line.slice(0, 64), line.slice(66)];
    const file = join(folder, name);
    if (!existsSync(file)) throw new Error(`${folder}: ${name} is in SHA256SUMS and not in the release`);
    if (sha256(file) !== want) throw new Error(`${folder}: ${name} differs from its sum in SHA256SUMS`);
  }
  const tool = join(folder, `frost${exe}`);
  if (!existsSync(tool)) throw new Error(`${folder}: no frost${exe} in the release`);
  return tool;
}

/**
 * A configuration for a check that drives the app through its bridge on a machine where nothing may
 * be shown: every window of the app's own configuration opens hidden, and the app has an identifier
 * of its own (`<identifier>.check`). The app lets one copy run per identifier and hands a second
 * launch to the first, which shows its window: a check launched beside someone's app would show it.
 */
function hiddenWindows(): string {
  const config = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
  const windows = config.app.windows.map((window: object) => ({ ...window, visible: false }));
  const file = join(root, "target/hidden-windows.conf.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ identifier: `${config.identifier}.check`, app: { windows } }, null, 2)}\n`);
  return file;
}

/**
 * The disk images the bundler wrote since `started`: in the `bundle/dmg` folder of a profile's folder
 * under the target folder, this machine's or a `--target`'s.
 */
function imagesSince(started: number): string[] {
  const folders = (dir: string) =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => join(dir, e.name))
      : [];
  const target = join(root, "target");
  return [...folders(target), ...folders(target).flatMap(folders)]
    .map((profile) => join(profile, "bundle", "dmg"))
    .filter((images) => existsSync(images))
    .flatMap((images) => readdirSync(images).map((name) => join(images, name)))
    .filter((file) => file.endsWith(".dmg") && statSync(file).mtimeMs >= started);
}

/** The engine tool to put inside the app, looked for the way the gate looks for it. */
function engineTool(): string {
  const named = process.env.FROST_BIN || output("git", ["config", "--get", "verify.frost"]);
  const onPath = (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, `frost${exe}`));
  const found = named ? [named] : onPath;
  const tool = found.find((file) => existsSync(file) && statSync(file).isFile());
  if (!tool) throw new Error(`no engine tool: ${named ?? "set FROST_BIN, or `git config verify.frost <path>`"}`);
  return tool;
}

/**
 * `engine.sha256` beside the staged engine: its version, then each of its files with its number
 * (`<sha256>  <path>`), which the app reads again at launch (`ide_engine::engine_damage`) and
 * says so when one no longer matches.
 */
export function writeEngineSums(staged: string, version: string): number {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && path !== join(staged, "engine.sha256")) files.push(path);
    }
  };
  walk(staged);
  const lines = files.map((path) => {
    const sum = createHash("sha256").update(readFileSync(path)).digest("hex");
    return `${sum}  ${relative(staged, path).split(sep).join("/")}`;
  });
  writeFileSync(join(staged, "engine.sha256"), `# ${version}\n${lines.join("\n")}\n`);
  return files.length;
}

/**
 * How a game from each template looks on the start screen, drawn by the engine going inside
 * (`ide-engine`'s example `template_looks`, the code the app draws them with) into `looks/`
 * beside it: the app's start screen shows them at once. One that cannot be drawn here (another
 * system's engine) is left to the app, which draws it the first time, as before.
 */
function drawLooks(frost: string, into: string) {
  const drawn = spawnSync(
    "cargo",
    ["run", "--release", "--quiet", "-p", "ide-engine", "--example", "template_looks", "--", frost, into],
    { cwd: root, stdio: "inherit", env: { ...process.env, CARGO_INCREMENTAL: "0" } },
  );
  if (drawn.status !== 0) {
    rmSync(into, { recursive: true, force: true });
    console.log("template looks: not drawn here, so the app draws them the first time");
  }
}

function main(): number {
  const args = process.argv.slice(2);
  const automation = args.includes("--automation");
  const hidden = args.includes("--hidden");
  if (hidden && !automation)
    throw new Error("--hidden is for a build with --automation: the app handed out shows its windows");
  // Stages the engine and its numbers, and builds nothing: to look at what goes inside.
  const stageOnly = args.includes("--stage-only");
  const at = args.indexOf("--engine");
  const release = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && !release) throw new Error("--engine needs the engine release's archive or folder");
  const rest = args.filter(
    (arg, i) => !["--automation", "--hidden", "--stage-only"].includes(arg) && i !== at && (at < 0 || i !== at + 1),
  );

  const tool = release ? engineRelease(release, join(root, "target/engine-release")) : engineTool();
  const version = output(tool, ["--version"]);
  if (!version) throw new Error(`${tool} --version failed: not an engine for this machine`);
  const staged = join(root, "target/bundled-engine/engine");
  rmSync(staged, { recursive: true, force: true });
  const folder = dirname(tool);
  const whole = ["players", "templates"].every((part) => existsSync(join(folder, part)));
  if (whole) {
    cpSync(folder, staged, { recursive: true });
  } else {
    mkdirSync(staged, { recursive: true });
    copyFileSync(tool, join(staged, `frost${exe}`));
  }
  chmodSync(join(staged, `frost${exe}`), 0o755);
  if (whole && !stageOnly) drawLooks(join(staged, `frost${exe}`), join(staged, "looks"));
  const counted = writeEngineSums(staged, version);
  console.log(`engine inside: ${version} (${whole ? folder : tool}), ${counted} files numbered in engine.sha256`);
  if (!whole)
    console.log("only the tool: no players or templates beside it, so this app cannot make a new game or export one");
  // Every crate and package built into the app, with its licence texts, carried in its resources.
  const notices = writeNotices();
  console.log(
    `packages inside: ${notices.crates} crates and ${notices.npm} npm packages in ${relative(root, notices.file)}`,
  );
  if (stageOnly) return 0;

  const started = Date.now();
  const build = spawnSync(
    process.execPath,
    [
      join(root, "scripts/tauri.ts"),
      "build",
      "--config",
      "src-tauri/tauri.release.conf.json",
      ...(hidden ? ["--config", hiddenWindows()] : []),
      // Only the grammars a game's files are written in (ide-language's `game-grammars`).
      "--features",
      automation ? "game-grammars,automation" : "game-grammars",
      ...rest,
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        // The disk image is laid out without asking Finder to arrange a window on this screen.
        CI: "true",
        // No symbol table in the program: a logged backtrace of the packaged app shows
        // addresses, not function names (the workspace profile keeps names for other builds).
        CARGO_PROFILE_RELEASE_STRIP: "true",
        // No source maps in the frontend the program carries (vite.config.ts reads this).
        COLDWAVE_SOURCEMAPS: "0",
      },
    },
  );
  if (build.status !== 0) return build.status ?? 1;

  // The bundler writes its disk image with zlib; it is written again with LZMA, as the signed one is.
  const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
  for (const dmg of imagesSince(started)) {
    const { before, after } = lzmaImage(dmg);
    console.log(`${basename(dmg)}: ${mb(before)} MiB with zlib, ${mb(after)} MiB with LZMA`);
  }

  if (automation) console.log("This build carries the automation bridge: for checking only, never hand it out.");
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`release-build: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
