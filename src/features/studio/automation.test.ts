/**
 * Tests and scripts never reach a person's installed app. A debug build takes its app
 * identity (and with it its data folder, settings, logs and single-instance scope) from the
 * worktree it was built in, and nothing in the automation folders names the installed app,
 * its identifier or a way to launch it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")) as {
  identifier: string;
  productName: string;
};

function files(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = `${folder}/${name}`;
    if (name === "node_modules" || name === "fixtures" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|mjs|js|json|toml|sh|py)$/.test(name) ? [path] : [];
  });
}

describe("automation stays away from the installed app", () => {
  it("gives a debug build the identity of its worktree, not the installed app's", () => {
    const dev = readFileSync("src-tauri/src/dev.rs", "utf8");
    expect(dev).toMatch(/config_mut\(\)\.identifier = identifier\(env!\("OPENIDEA_WORKTREE_ROOT"\)\)/);
    // The prefix every worktree identity starts with is not the installed app's identifier.
    const prefix = /format!\("([^"{]+)\{hash/.exec(dev)?.[1];
    expect(prefix).toBeTruthy();
    expect(conf.identifier.startsWith(prefix!)).toBe(false);
    expect(prefix!.startsWith(conf.identifier)).toBe(false);
    // And it is applied whenever debug assertions are on: `pnpm tauri dev`, `pnpm dev:app`
    // and a `--debug` bundle alike.
    const lib = readFileSync("src-tauri/src/lib.rs", "utf8");
    expect(lib).toMatch(/#\[cfg\(debug_assertions\)\]\s*(?:let context = )?[^;]*dev::configure/);
  });

  it("names the installed app nowhere in tests, benchmarks or scripts", () => {
    const scanned = ["e2e", "smoke", "perf", "evals", "scripts"]
      .flatMap(files)
      .concat("package.json", "playwright.config.ts");
    expect(scanned.length).toBeGreaterThan(100);
    const forbidden = [
      conf.identifier,
      `/Applications/${conf.productName}`,
      `${conf.productName}.app`,
      "open -a",
      "target/release/bundle",
    ];
    const hits: string[] = [];
    for (const file of scanned) {
      // The fork tool writes the app's name and identifier into the app itself; that is its job.
      if (/^scripts\/(fork_|test_fork)/.test(file)) continue;
      const text = readFileSync(file, "utf8");
      for (const what of forbidden) if (text.includes(what)) hits.push(`${file}: ${what}`);
    }
    expect(hits).toEqual([]);
  });
});
