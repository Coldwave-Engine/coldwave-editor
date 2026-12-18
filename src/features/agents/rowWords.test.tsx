/**
 * The row's words: what a row that only says an agent's model, effort and mode says is
 * what the composer's row says in its closed controls, for every mode of the agents built in.
 * The start screen's row once said the agent's own name for a mode ("Bypass permissions") where
 * the game's composer says ours ("Never asks").
 */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfigOption } from "@/bindings";
import { useProject } from "@/platform/project";
import { ComposerRow } from "./ComposerRow";
import { rowWords } from "./rowControls";

beforeEach(() => {
  localStorage.clear();
  useProject.setState({ project: { root: "/games/pong" } as never });
});

type Values = [value: string, name: string][];
const option = (id: string, category: string, current: string, values: Values): AgentConfigOption => ({
  id,
  name: id,
  category,
  description: null,
  current,
  via: "option",
  values: values.map(([value, name]) => ({ value, name, description: null })),
});
const model = option("model", "model", "opus", [
  ["opus", "Opus 5.5"],
  ["sonnet", "Sonnet 5"],
]);
const effort = option("effort", "thought_level", "medium", [
  ["low", "Low"],
  ["medium", "Medium"],
]);
// As each agent's driver reports its modes (crates/ide-agent/src/native).
const MODES: Record<string, Values> = {
  claude: [
    ["default", "Default"],
    ["acceptEdits", "Accept edits"],
    ["plan", "Plan"],
    ["auto", "Auto"],
    ["bypassPermissions", "Bypass permissions"],
  ],
  codex: [
    ["read-only", "Read Only"],
    ["ask", "Ask"],
    ["auto", "Auto"],
    ["full-access", "Full Access"],
    ["configured", "Configured"],
  ],
  copilot: [
    ["agent", "Agent"],
    ["plan", "Plan"],
    ["autopilot", "Autopilot"],
  ],
  // An agent known only by what it reports.
  other: [
    ["code", "Code"],
    ["yolo", "YOLO"],
  ],
};
const config = (provider: string, mode: string) => [model, effort, option("mode", "mode", mode, MODES[provider]!)];
const said = (provider: string, mode: string) => rowWords(provider, config(provider, mode)).map((word) => word.text);

describe("the row's words", () => {
  it("names a mode in the editor's words, never the agent's, where the editor has a word for it", () => {
    expect(said("claude", "bypassPermissions")).toEqual(["Opus 5.5", "Medium", "Never asks"]);
    expect(said("claude", "acceptEdits")).toEqual(["Opus 5.5", "Medium", "On trial"]);
    expect(said("claude", "default")).toEqual(["Opus 5.5", "Medium", "Asks first"]);
    expect(said("claude", "plan")).toEqual(["Opus 5.5", "Medium", "Plans only"]);
    expect(said("codex", "full-access")).toEqual(["Opus 5.5", "Medium", "Never asks"]);
    expect(said("other", "yolo")).toEqual(["Opus 5.5", "Medium", "Never asks"]);
    // A mode the editor has no word for keeps the agent's, marked as its own.
    expect(rowWords("other", config("other", "code")).at(-1)).toEqual({ text: "Code", verbatim: true });
  });

  it("says nothing of a setting the agent does not report, and the chosen value over the reported one", () => {
    expect(rowWords("claude", [])).toEqual([]);
    expect(rowWords("claude", [model]).map((word) => word.text)).toEqual(["Opus 5.5"]);
    expect(
      rowWords("claude", config("claude", "default"), { model: "sonnet", mode: "bypassPermissions" }).map(
        (word) => word.text,
      ),
    ).toEqual(["Sonnet 5", "Medium", "Never asks"]);
  });

  it("is what the composer's row says in its closed controls, for every mode of every agent", () => {
    for (const [provider, modes] of Object.entries(MODES)) {
      for (const [mode] of modes) {
        const { unmount } = render(
          <ComposerRow provider={provider} config={config(provider, mode)} onChange={vi.fn()} />,
        );
        const shown = ["Model", "Effort", "Mode"].map((name) => screen.getByRole("button", { name }).textContent);
        expect(said(provider, mode), `${provider} ${mode}`).toEqual(shown);
        unmount();
      }
    }
  });
});
