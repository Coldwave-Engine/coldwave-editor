import { beforeEach, expect, it } from "vitest";
import { readPreviousDraftSettings, writePreviousDraftSettings } from "./homeDraftRecovery";
import type { Draft } from "./store";

const settings: Draft = {
  provider: "codex",
  config: { model: "chosen" },
  thoughtLevels: { chosen: { effort: "high" } },
  projectRoot: "/p/member",
  routeId: "remote.route",
  localProvider: "codex",
  isolation: "worktree",
  isolationChosen: true,
  base: "feature",
  optionsContext: "chosen-context",
  mcpOverrides: { disabledServer: false, enabledServer: true },
};
beforeEach(() => localStorage.clear());

it("round-trips destination settings only within the exact project and host scope", () => {
  writePreviousDraftSettings("local:/p", settings);
  expect(readPreviousDraftSettings("local:/p")).toEqual(settings);
  expect(readPreviousDraftSettings("remote:/p")).toBeNull();
  expect(readPreviousDraftSettings("local:/other")).toBeNull();
  writePreviousDraftSettings("local:/p", null);
  expect(readPreviousDraftSettings("local:/p")).toBeNull();
});

it("rejects malformed or over-budget settings and never retains unrecognized fields", () => {
  const key = "openidea.agents.previous-draft.v1:p";
  for (const value of [
    null,
    { ...settings, config: [] },
    { ...settings, isolation: "unsafe" },
    { ...settings, base: 3 },
    { ...settings, provider: "x".repeat(161) },
    { ...settings, thoughtLevels: { model: { effort: 5 } } },
  ]) {
    localStorage.setItem(key, JSON.stringify(value));
    expect(readPreviousDraftSettings("p")).toBeNull();
  }
  localStorage.setItem(key, JSON.stringify({ ...settings, unexpected: "not restored" }));
  expect(readPreviousDraftSettings("p")).toEqual(settings);
  localStorage.setItem(key, " ".repeat(128 * 1024 + 1));
  expect(readPreviousDraftSettings("p")).toBeNull();
});

it("rejects invalid or unbounded MCP override maps instead of changing their enablement", () => {
  const key = "openidea.agents.previous-draft.v1:p";
  for (const mcpOverrides of [
    null,
    [],
    { server: "false" },
    { server: 0 },
    { server: {} },
    { "": false },
    { ["x".repeat(257)]: true },
    Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`server-${i}`, false])),
  ]) {
    localStorage.setItem(key, JSON.stringify({ ...settings, mcpOverrides }));
    expect(readPreviousDraftSettings("p")).toBeNull();
  }
});

it("retains compatibility with drafts saved before per-session MCP choices existed", () => {
  const { mcpOverrides: _, ...legacy } = settings;
  writePreviousDraftSettings("p", legacy);
  expect(readPreviousDraftSettings("p")).toEqual(legacy);
});
