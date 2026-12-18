/**
 * Signs the installable app with a maintainer's own Developer ID and has Apple notarise it:
 * `node scripts/release-sign.ts`, on the maintainer's Mac, after
 * `pnpm release:build --engine <the engine release> --bundles app`. It writes
 * `target/signed/Coldwave-<app version>-<engine revision>-macos-arm64.dmg`.
 *
 * What it needs is the maintainer's own, and this script reads none of it: it passes two names
 * to Apple's tools, which find what they name in the maintainer's keychain.
 *
 *   COLDWAVE_SIGN_IDENTITY    the Developer ID Application certificate's name,
 *                             "Developer ID Application: NAME (TEAM)"
 *                             (`security find-identity -v -p codesigning` lists them)
 *   COLDWAVE_NOTARY_PROFILE   a notarytool profile, stored once by the maintainer with
 *                             `xcrun notarytool store-credentials PROFILE --apple-id ... --team-id ...`
 *
 * In order: every program inside the app (the engine and its players) is signed, then the app,
 * each with the hardened runtime, a secure timestamp and the entitlements below; the app is
 * checked, sent to Apple's notary service and stapled; a disk image is made of it (the app and a
 * link to Applications), signed, notarised, stapled and assessed by Gatekeeper as a download is.
 *
 * `--dry-run` prints every command and runs none. `COLDWAVE_SIGN_IDENTITY=-` rehearses it on any
 * Mac with no certificate: signed ad hoc, with the hardened runtime and the same entitlements,
 * nothing sent to Apple, so the app runs as the notarised one will. `--app PATH` names the app to
 * sign, where the build said it wrote it. A build with the automation bridge in it
 * (`--automation`) is refused a real signature, since it is never handed out; a rehearsal signs
 * it, so the signed app can be driven through its bridge.
 */
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeEngineSums } from "./release-build.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

/**
 * The app's own entitlements are the file the bundler signs it with (`bundle.macOS.entitlements`
 * in src-tauri/tauri.conf.json): one list, whoever signs. It says why each is there.
 */
export const APP_ENTITLEMENTS_FILE = "src-tauri/Entitlements.plist";

/**
 * The engine's programs (`frost` and the players): each may open a game's own compiled library
 * (its C# compiled ahead of time, or Fusion's), which whoever made the game signed, not us.
 */
export const ENGINE_ENTITLEMENTS = ["com.apple.security.cs.disable-library-validation"];

/** `frost` of a release with C# (a `csharp-web/` beside it) runs .NET's runtime, which compiles as it runs. */
export const CSHARP_ENTITLEMENTS = [
  ...ENGINE_ENTITLEMENTS,
  "com.apple.security.cs.allow-jit",
  "com.apple.security.cs.allow-unsigned-executable-memory",
];

/**
 * The disk image's compression: LZMA (ULMO), which every macOS the app runs on opens (10.15 and
 * later). Measured on 11 Dec 2026: 36 to 38% smaller than the zlib (UDZO) the bundler writes, on
 * the app's program and the engine's `frost` alike.
 */
export const DMG_FORMAT = "ULMO";

/** Writes the disk image `dmg` again with LZMA, in its place; answers its size before and after. */
export function lzmaImage(dmg: string): { before: number; after: number } {
  const before = statSync(dmg).size;
  const lzma = `${dmg}.lzma.dmg`;
  const command = ["hdiutil", "convert", dmg, "-format", DMG_FORMAT, "-ov", "-o", lzma];
  const done = spawnSync(command[0]!, command.slice(1), { stdio: "ignore" });
  if (done.status !== 0) throw new Error(`hdiutil could not write ${basename(dmg)} with LZMA`);
  renameSync(lzma, dmg);
  return { before, after: statSync(dmg).size };
}

/**
 * Writes `engine.sha256` in `engine` again for the files as they are now, keeping its first line (the
 * engine's version): signing a program changes its bytes, and the app checks its engine against these
 * numbers at launch, saying it is damaged when one differs. Answers how many files it numbered.
 */
export function resumEngine(engine: string): number {
  const sums = join(engine, "engine.sha256");
  const version = (readFileSync(sums, "utf8").split("\n")[0] ?? "").replace(/^# /, "");
  return writeEngineSums(engine, version);
}

/** An entitlements file that grants each of `keys`. */
export function entitlements(keys: string[]): string {
  const body = keys.map((key) => `  <key>${key}</key>\n  <true/>\n`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${body}</dict>\n</plist>\n`;
}

/** Whether these first bytes of a file are a Mach-O program or library (one architecture or several). */
export function isMachO(head: Buffer): boolean {
  if (head.length < 8) return false;
  const magic = head.readUInt32BE(0);
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(magic)) return true;
  // A universal binary; a Java class file starts with the same four bytes and then its version, 45 or more.
  return magic === 0xcafebabe && head.readUInt32BE(4) < 20;
}

/** Every Mach-O file under `dir`, the deepest first, so each is signed before what holds it. */
export function machOs(dir: string): string[] {
  const found: string[] = [];
  const head = Buffer.alloc(8);
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const fd = openSync(path, "r");
        const read = readSync(fd, head, 0, 8, 0);
        closeSync(fd);
        if (isMachO(head.subarray(0, read))) found.push(path);
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => b.split(sep).length - a.split(sep).length || a.localeCompare(b));
}

export interface Plan {
  app: string;
  identity: string;
  /** null: nothing is sent to Apple (an ad hoc rehearsal). */
  profile: string | null;
  /** The programs inside the app, the deepest first, each with its entitlements file. */
  inside: { path: string; entitlements: string }[];
  appEntitlements: string;
  dmg: string;
  stage: string;
}

/** The commands, in order, that sign, notarise and pack `plan.app`. */
export function commands(plan: Plan): string[][] {
  const adHoc = plan.identity === "-";
  const sign = (path: string, entitlementsFile?: string) => [
    "codesign",
    "--force",
    "--options",
    "runtime",
    ...(adHoc ? [] : ["--timestamp"]),
    "--sign",
    plan.identity,
    ...(entitlementsFile ? ["--entitlements", entitlementsFile] : []),
    path,
  ];
  const notarise = (path: string) =>
    plan.profile ? [["xcrun", "notarytool", "submit", path, "--keychain-profile", plan.profile, "--wait"]] : [];
  const zip = `${plan.stage}.zip`;
  const staple = (path: string) => (plan.profile ? [["xcrun", "stapler", "staple", path]] : []);
  return [
    ...plan.inside.map((each) => sign(each.path, each.entitlements)),
    sign(plan.app, plan.appEntitlements),
    ["codesign", "--verify", "--strict", "--deep", "--verbose=2", plan.app],
    ...(plan.profile ? [["ditto", "-c", "-k", "--keepParent", plan.app, zip]] : []),
    ...notarise(zip),
    ...staple(plan.app),
    ["ditto", plan.app, join(plan.stage, basename(plan.app))],
    ["ln", "-s", "/Applications", join(plan.stage, "Applications")],
    ["hdiutil", "create", "-volname", "Coldwave", "-srcfolder", plan.stage, "-ov", "-format", DMG_FORMAT, plan.dmg],
    ["codesign", "--force", ...(adHoc ? [] : ["--timestamp"]), "--sign", plan.identity, plan.dmg],
    ...notarise(plan.dmg),
    ...staple(plan.dmg),
    ...(plan.profile
      ? [
          ["spctl", "--assess", "--type", "execute", "--verbose=2", plan.app],
          ["spctl", "--assess", "--type", "open", "--context", "context:primary-signature", "--verbose=2", plan.dmg],
        ]
      : []),
  ];
}

function output(command: string, args: string[]): string {
  const done = spawnSync(command, args, { encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${done.stderr.trim()}`);
  return done.stdout.trim();
}

function main(): number {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const at = args.indexOf("--app");
  const app = at >= 0 ? args[at + 1] : undefined;
  if (!app) throw new Error("name the app to sign: --app PATH, where `pnpm release:build` said it wrote it");
  const identity = process.env.COLDWAVE_SIGN_IDENTITY;
  if (!identity)
    throw new Error("set COLDWAVE_SIGN_IDENTITY to your Developer ID Application certificate's name, or - to rehearse");
  const profile = identity === "-" ? null : process.env.COLDWAVE_NOTARY_PROFILE;
  if (profile === undefined) throw new Error("set COLDWAVE_NOTARY_PROFILE to your notarytool keychain profile");
  if (!existsSync(join(app, "Contents/Info.plist"))) throw new Error(`${app}: no app there; build it first`);

  const contents = join(app, "Contents");
  const program = join(
    contents,
    "MacOS",
    output("plutil", ["-extract", "CFBundleExecutable", "raw", join(contents, "Info.plist")]),
  );
  // A rehearsal may sign the build that can be driven, to drive it signed as a release is; a
  // signature for other people never goes on it.
  if (identity !== "-" && readFileSync(program).includes("debug MCP bridge"))
    throw new Error(`${app} carries the automation bridge: build it again without --automation`);
  const version = output("plutil", ["-extract", "CFBundleShortVersionString", "raw", join(contents, "Info.plist")]);
  const engine = join(contents, "Resources/engine");
  const sums = join(engine, "engine.sha256");
  const revision = existsSync(sums)
    ? (/ (r\d+) /.exec(readFileSync(sums, "utf8").split("\n")[0] ?? "")?.[1] ?? "engine")
    : "engine";

  const work = join(root, "target/sign");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const file = (name: string, keys: string[]) => {
    const path = join(work, name);
    writeFileSync(path, entitlements(keys));
    return path;
  };
  const appFile = join(root, APP_ENTITLEMENTS_FILE);
  const engineFile = file("engine.entitlements", ENGINE_ENTITLEMENTS);
  const csharpFile = file("csharp.entitlements", CSHARP_ENTITLEMENTS);
  const csharp = existsSync(join(engine, "csharp-web"));
  const inside = machOs(contents)
    .filter((path) => path !== program)
    .map((path) => ({
      path,
      entitlements:
        path === join(engine, "frost") && csharp ? csharpFile : path.startsWith(engine + sep) ? engineFile : appFile,
    }));
  const out = join(root, "target/signed");
  const plan: Plan = {
    app,
    identity,
    profile,
    inside,
    appEntitlements: appFile,
    dmg: join(out, `Coldwave-${version}-${revision}-macos-arm64.dmg`),
    stage: join(work, "Coldwave"),
  };
  console.log(
    `${inside.length} programs inside ${basename(app)}, then the app, signed as ${identity === "-" ? "ad hoc (a rehearsal)" : identity}`,
  );
  if (!dry) {
    mkdirSync(plan.stage, { recursive: true });
    mkdirSync(out, { recursive: true });
  }
  const signedEngine = inside.some((each) => each.path.startsWith(engine + sep)) && existsSync(sums);
  for (const [i, command] of commands(plan).entries()) {
    console.log(`$ ${command.join(" ")}`);
    if (!dry) {
      const [tool, ...rest] = command as [string, ...string[]];
      const done = spawnSync(tool, rest, { stdio: "inherit" });
      if (done.status !== 0)
        throw new Error(`${tool} failed (exit ${done.status ?? "signal"}); nothing after it was run`);
    }
    // The programs inside are signed first, each a command: then the engine's numbers are its files'
    // as signed, before the app's signature seals them.
    if (signedEngine && i === inside.length - 1) {
      console.log("engine.sha256 written again for the signed programs");
      if (!dry) resumEngine(engine);
    }
  }
  console.log(
    dry
      ? "dry run: nothing was run"
      : `signed: ${plan.dmg}${profile ? " (notarised and stapled)" : " (ad hoc: for this Mac only)"}`,
  );
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`release-sign: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
