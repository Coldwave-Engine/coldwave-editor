// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engineRelease } from "./release-build.ts";
import {
  CSHARP_ENTITLEMENTS,
  commands,
  resumEngine,
  entitlements,
  isMachO,
  machOs,
  type Plan,
} from "./release-sign.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "release-sign-"));
  dirs.push(dir);
  return dir;
}
const sum = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const word = (value: number, extra = 0) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(value, 0);
  head.writeUInt32BE(extra, 4);
  return head;
};

describe("isMachO", () => {
  it("knows a program for one architecture or several, and not a Java class or a script", () => {
    expect(isMachO(word(0xcffaedfe))).toBe(true);
    expect(isMachO(word(0xcafebabe, 2))).toBe(true);
    expect(isMachO(word(0xcafebabe, 0x41))).toBe(false);
    expect(isMachO(Buffer.from("#!/bin/sh\n"))).toBe(false);
    expect(isMachO(Buffer.alloc(3))).toBe(false);
  });
});

describe("machOs", () => {
  it("finds every program under a folder, the deepest first", () => {
    const dir = scratch();
    mkdirSync(join(dir, "engine/players/desktop"), { recursive: true });
    writeFileSync(join(dir, "engine/frost"), word(0xcffaedfe));
    writeFileSync(join(dir, "engine/players/desktop/player"), word(0xcffaedfe));
    writeFileSync(join(dir, "engine/README.md"), "# not a program\n");
    expect(machOs(dir)).toEqual([join(dir, "engine/players/desktop/player"), join(dir, "engine/frost")]);
  });
});

describe("commands", () => {
  const plan = (identity: string, profile: string | null): Plan => ({
    app: "/b/Game.app",
    identity,
    profile,
    inside: [{ path: "/b/Game.app/Contents/Resources/engine/frost", entitlements: "/s/engine.entitlements" }],
    appEntitlements: "/s/app.entitlements",
    dmg: "/o/Coldwave.dmg",
    stage: "/s/Coldwave",
  });

  it("signs what is inside before the app, notarises and staples the app and then its disk image", () => {
    const run = commands(plan("Developer ID Application: A (T)", "p")).map((command) => command.join(" "));
    const at = (start: string) => run.findIndex((line) => line.startsWith(start));
    expect(run[0]).toContain("--options runtime --timestamp --sign Developer ID Application: A (T)");
    expect(run[0]).toContain("engine/frost");
    expect(run[1]).toMatch(/--entitlements \/s\/app.entitlements \/b\/Game.app$/);
    expect(at("xcrun notarytool submit /s/Coldwave.zip")).toBeLessThan(at("xcrun stapler staple /b/Game.app"));
    expect(at("xcrun stapler staple /b/Game.app")).toBeLessThan(at("hdiutil create"));
    expect(at("hdiutil create")).toBeLessThan(at("xcrun notarytool submit /o/Coldwave.dmg"));
    expect(run.at(-1)).toContain("spctl --assess --type open");
  });

  it("rehearses ad hoc with the hardened runtime and sends nothing to Apple", () => {
    const run = commands(plan("-", null)).map((command) => command.join(" "));
    expect(run[0]).toContain("--options runtime --sign -");
    expect(run.join("\n")).not.toMatch(/--timestamp|notarytool|stapler|spctl/);
  });
});

describe("entitlements", () => {
  it("is a property list that grants each key", () => {
    const text = entitlements(CSHARP_ENTITLEMENTS);
    for (const key of CSHARP_ENTITLEMENTS) expect(text).toContain(`<key>${key}</key>\n  <true/>`);
    expect(text).toMatch(
      /^<\?xml [^>]*>\n<!DOCTYPE plist [^>]*>\n<plist version="1.0">\n<dict>\n[\s\S]*<\/dict>\n<\/plist>\n$/,
    );
  });
});

describe("resumEngine", () => {
  it("numbers the engine's files again as they are after signing, keeping its version", () => {
    const engine = scratch();
    writeFileSync(join(engine, "frost"), "as linked");
    writeFileSync(join(engine, "engine.sha256"), `# frost 0.0.1 r9 (commit abc)\n${sum("as linked")}  frost\n`);
    writeFileSync(join(engine, "frost"), "as signed");
    expect(resumEngine(engine)).toBe(1);
    expect(readFileSync(join(engine, "engine.sha256"), "utf8")).toBe(
      `# frost 0.0.1 r9 (commit abc)\n${sum("as signed")}  frost\n`,
    );
  });
});

describe("engineRelease", () => {
  function release(): { archive: string; folder: string } {
    const dir = scratch();
    const folder = join(dir, "coldwave-0.0.1-r9-macos-arm64");
    mkdirSync(join(folder, "templates/pong"), { recursive: true });
    writeFileSync(join(folder, "frost"), "engine");
    writeFileSync(join(folder, "templates/pong/game.toml"), "name = 'pong'\n");
    writeFileSync(
      join(folder, "SHA256SUMS"),
      `${sum("engine")}  frost\n${sum("name = 'pong'\n")}  templates/pong/game.toml\n`,
    );
    const archive = `${folder}.tar.gz`;
    expect(spawnSync("tar", ["-czf", archive, "-C", dir, "coldwave-0.0.1-r9-macos-arm64"]).status).toBe(0);
    writeFileSync(`${archive}.sha256`, `${sum(readFileSync(archive))}  ${archive}\n`);
    return { archive, folder };
  }

  it("unpacks an archive whose sum holds and gives its frost", () => {
    const { archive } = release();
    const into = join(scratch(), "unpacked");
    expect(engineRelease(archive, into)).toBe(join(into, "coldwave-0.0.1-r9-macos-arm64/frost"));
  });

  it("refuses an archive that is not the one its sum names", () => {
    const { archive } = release();
    writeFileSync(`${archive}.sha256`, `${"0".repeat(64)}  x\n`);
    expect(() => engineRelease(archive, join(scratch(), "unpacked"))).toThrow(/its sum is/);
  });

  it("refuses a folder with a file changed since its release", () => {
    const { folder } = release();
    writeFileSync(join(folder, "templates/pong/game.toml"), "name = 'changed'\n");
    expect(() => engineRelease(folder, scratch())).toThrow(/templates\/pong\/game.toml differs/);
  });
});
