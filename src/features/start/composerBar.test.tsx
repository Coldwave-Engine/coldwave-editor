/**
 * The start composer's row: the agent's model, effort and mode for its next conversation,
 * in the words the game's composer says them in. A real agent reports its modes in its own
 * words; the row once showed those ("Bypass permissions" for the mode chosen as "Never asks").
 */
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
import type { AgentConfigOption, AgentProvider } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { ComposerBar } from "./ComposerBar";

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
/** Claude Code, with its settings as its driver reports them. */
const claude = (mode: string) =>
  ({
    id: "claude",
    name: "Claude Code",
    installed: true,
    config: [
      option("model", "model", "opus", [["opus", "Opus 5.5"]]),
      option("mode", "mode", mode, [
        ["default", "Default"],
        ["acceptEdits", "Accept edits"],
        ["plan", "Plan"],
        ["bypassPermissions", "Bypass permissions"],
      ]),
    ],
  }) as unknown as AgentProvider;
const settings = () => screen.getAllByTestId("start-composer-setting").map((el) => el.textContent);
const before = useAgents.getState();
afterEach(() => useAgents.setState(before, true));

it("says the agent's mode in the editor's words, as the game's composer does", () => {
  useAgents.setState({ providers: [claude("default")] });
  const { rerender } = render(<ComposerBar agent="Claude Code" />);
  expect(settings()).toEqual(["Opus 5.5", "Asks first"]);
  // The person chose the mode that never asks in a game: the start screen says the same words.
  useAgents.setState((s) => ({ draft: { ...s.draft, provider: "claude", config: { mode: "bypassPermissions" } } }));
  rerender(<ComposerBar agent="Claude Code" />);
  expect(settings()).toEqual(["Opus 5.5", "Never asks"]);
  expect(screen.queryByText("Bypass permissions")).toBeNull();
  useAgents.setState((s) => ({ draft: { ...s.draft, config: { mode: "acceptEdits" } } }));
  rerender(<ComposerBar agent="Claude Code" />);
  expect(settings()).toEqual(["Opus 5.5", "On trial"]);
});
