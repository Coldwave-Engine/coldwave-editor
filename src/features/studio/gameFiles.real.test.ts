/**
 * The assets browser's reading of a game the real engine makes: Ballast, from the engine's own
 * template (`frost new`, the tool `FROST_BIN` names, else the pin `git config verify.frost`). Each
 * file is the kind the game uses it as, and every picture and sound a room or the project
 * names is used by something. Skipped when no engine is at hand.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { assetKind, isAsset, kindOf, scenesOf, usesOf } from "./gameFiles";

function engine(): string | null {
  const named = process.env.FROST_BIN;
  if (named && existsSync(named)) return named;
  try {
    const pinned = execFileSync("git", ["config", "verify.frost"], { encoding: "utf8" }).trim();
    return pinned && existsSync(pinned) ? pinned : null;
  } catch {
    return null;
  }
}

const frost = engine();
const dir = frost ? mkdtempSync(join(tmpdir(), "coldwave-files-")) : "";
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function files(root: string, under = ""): string[] {
  return readdirSync(join(root, under)).flatMap((name) => {
    const path = under ? `${under}/${name}` : name;
    return statSync(join(root, path)).isDirectory() ? files(root, path) : [path];
  });
}

describe.skipIf(!frost)("a game the real engine makes", () => {
  it("is read as the game uses it: its tileset, its sheets, its sounds, its rooms and its scripts", () => {
    execFileSync(frost!, ["new", "g", "--template", "ballast"], { cwd: dir, stdio: "ignore" });
    const root = join(dir, "g");
    const all = files(root);
    const project = readFileSync(join(root, "game.toml"), "utf8");
    const scenes = scenesOf(project);
    expect(scenes).toEqual(["room1.toml", "room2.toml", "room3.toml"]);
    const texts: Record<string, string> = { "game.toml": project };
    for (const path of all)
      if (scenes.includes(path) || path.endsWith(".luau")) texts[path] = readFileSync(join(root, path), "utf8");
    const kind = (path: string) => kindOf(path, texts, "game.toml", scenes);
    expect(kind("art/tiles.png")).toBe("tileset");
    expect(kind("art/hero.png")).toBe("sheet");
    expect(kind("art/things.png")).toBe("sheet");
    expect(kind("main.luau")).toBe("script");
    // Ballast names kit.luau under `libraries`: a library, and to the assets views a script as before.
    expect(kind("kit.luau")).toBe("library");
    expect(assetKind(kind("kit.luau"))).toBe("script");
    for (const path of all.filter((p) => p.startsWith("sounds/") && p.endsWith(".wav")))
      expect(kind(path)).toBe("sound");
    // The hero is a thing of each room; every sound the project lists is used by it.
    expect(
      usesOf("art/hero.png", texts, "game.toml", scenes)
        .filter((u) => u.what === "thing")
        .map((u) => u.name),
    ).toContain("hero");
    const listed = [...project.matchAll(/"(sounds\/[^"]+)"/g)].map((m) => m[1]!);
    expect(listed.length).toBeGreaterThan(5);
    for (const sound of listed) expect(usesOf(sound, texts, "game.toml", scenes).length).toBeGreaterThan(0);
    // What nothing names is what the template keeps beside its art: the pictures it makes them from, the shots.
    const unused = all.filter((p) => isAsset(p) && usesOf(p, texts, "game.toml", scenes).length === 0);
    expect(unused.every((p) => p.startsWith("shots/") || p.startsWith("art/"))).toBe(true);
  });
});
