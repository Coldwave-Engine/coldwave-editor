// @vitest-environment node
import { join, resolve } from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { checkModulePaths, modulePathCollisions } from "./check-module-paths.ts";

describe("case-insensitive frontend module paths", () => {
  it("rejects the mixed-extension names that resolve to the wrong module on macOS", () => {
    expect(
      modulePathCollisions(["plugins/CrewAccount.tsx", "plugins/crewAccount.ts", "plugins/CrewAccount.module.css"]),
    ).toEqual([["plugins/CrewAccount.tsx", "plugins/crewAccount.ts"]]);
    expect(modulePathCollisions(["agents/ComposerContext.tsx", "agents/composerContext.ts"])).toHaveLength(1);
    expect(
      modulePathCollisions([
        "plugins/CrewAccountControl.tsx",
        "plugins/crewAccountState.ts",
        "other/crewAccountState.ts",
      ]),
    ).toEqual([]);
  });
  it("detects colliding modules from real files before TypeScript or Vite resolves them", async () => {
    const directory = await mkdtemp(join(tmpdir(), "coldwave-module-paths-"));
    try {
      await writeFile(join(directory, "CrewAccount.tsx"), "export const view = true;");
      await writeFile(join(directory, "crewAccount.ts"), "export const state = true;");
      await expect(checkModulePaths(directory)).rejects.toThrow("Module names collide on case-insensitive filesystems");
    } finally {
      await rm(directory, { recursive: true });
    }
  });
  it("checks the actual source tree, including newly created untracked modules", async () => {
    await expect(checkModulePaths(resolve("src"))).resolves.toBeUndefined();
  });
});
