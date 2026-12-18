import { afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { everyTool, featureStarts, setEveryTool } from "./features";

afterEach(() => setEveryTool(false));

/** The names the editor underneath activates, read from its own list. */
function upstreamNames(): string[] {
  const source = readFileSync("src/features/index.ts", "utf8");
  const list = source.slice(source.indexOf("const features:"), source.indexOf("function activateAll"));
  return [...list.matchAll(/^\s*\["([a-z-]+)",/gm)].map((m) => m[1]!);
}

it("starts what making a game needs, and none of the tools for other work", () => {
  const names = upstreamNames();
  expect(names.length).toBeGreaterThan(40);
  expect(names.filter(featureStarts)).toEqual([
    "project-trust",
    "editor",
    "editor-lsp",
    "mcp",
    "app",
    "whats-new",
    "onboarding",
    "welcome",
    "project-tree",
    "search",
    "code-insight",
    "vcs",
    "terminal",
    "run",
    "macros",
    "debugger",
    "color-preview",
    "templates",
    "todo",
    "settings",
    "perf",
    "plugins",
    "tools",
    "scratch",
    "viewers",
    "analysis",
    "agents",
    "engine",
    "studio",
    "start",
    "vim",
    "lsp-messages",
  ]);
  // Also the pages listed for the Settings window.
  expect(featureStarts("github")).toBe(false);
  expect(featureStarts("database")).toBe(false);
  expect(featureStarts("locale")).toBe(true);
});

it("starts everything once the person asks for every tool", () => {
  setEveryTool(true);
  expect(everyTool()).toBe(true);
  expect(upstreamNames().every(featureStarts)).toBe(true);
});

it("has the activation skip what is left out", () => {
  const source = readFileSync("src/features/index.ts", "utf8");
  expect(source).toContain("if (!featureStarts(name)) continue;");
});
