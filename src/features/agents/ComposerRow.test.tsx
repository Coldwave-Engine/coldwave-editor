import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AgentConfigOption } from "@/bindings";
import { useProject } from "@/platform/project";
import { ComposerRow } from "./ComposerRow";

beforeEach(() => {
  localStorage.clear();
  useProject.setState({ project: { root: "/games/pong" } as never });
});

type Values = [value: string, name: string, description?: string][];
const option = (id: string, name: string, category: string, current: string, values: Values): AgentConfigOption => ({
  id,
  name,
  category,
  description: null,
  current,
  via: "option",
  values: values.map(([value, label, description]) => ({ value, name: label, description: description ?? null })),
});
const models = (count: number) =>
  option(
    "model",
    "Model",
    "model",
    "m1",
    Array.from({ length: count }, (_, i) => [`m${i + 1}`, `Model ${i + 1}`] as [string, string]),
  );
const codex = (count = 3) => [
  models(count),
  option("reasoning_effort", "Reasoning", "thought_level", "low", [
    ["low", "Low"],
    ["high", "High"],
  ]),
  option("mode", "Mode", "mode", "configured", [
    ["read-only", "Read Only", "Reads files; asks before editing or running anything that writes"],
    ["ask", "Ask"],
    ["configured", "Configured", "Uses the permissions configured by Codex"],
  ]),
  option("collaboration_mode", "Collaboration mode", "collaboration_mode", "default", [
    ["default", "Default"],
    ["plan", "Plan", "Plan before making changes"],
  ]),
];
const catalog = { refreshing: false, error: null, onRefresh: vi.fn() };
const names = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));

it("reads model, effort, mode, in that order, each with its value in plain words", () => {
  render(<ComposerRow provider="codex" config={codex()} onChange={vi.fn()} catalog={catalog} />);
  expect(names()).toEqual(["Model", "Effort", "Mode"]);
  expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("Model 1");
  expect(screen.getByRole("button", { name: "Effort" })).toHaveTextContent("Low");
  // The row says the short name; the whole one is in the menu and on hover.
  expect(screen.getByRole("button", { name: "Mode" })).toHaveTextContent(/^Default$/);
  expect(screen.getByRole("button", { name: "Mode" })).toHaveAttribute("title", "Mode: As Codex is set up");
});

it("lists models only in the model's menu: no settings, no refresh, and no search while the list is short", () => {
  render(<ComposerRow provider="codex" config={codex()} onChange={vi.fn()} catalog={catalog} />);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const menu = screen.getByRole("dialog", { name: "Model" });
  expect(within(menu).getAllByRole("option")).toHaveLength(3);
  expect(menu).not.toHaveTextContent(/Mode\b|Collaboration|Configured|Refresh/);
  expect(within(menu).queryByRole("button")).toBeNull();
  expect(within(menu).queryByRole("searchbox")).toBeNull();
  expect(within(menu).queryByRole("textbox")).toBeNull();
});

it("searches a long list of models", () => {
  render(<ComposerRow provider="codex" config={codex(9)} onChange={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const menu = screen.getByRole("dialog", { name: "Model" });
  expect(within(menu).getByPlaceholderText("Search…")).toBeInTheDocument();
});

it("sets every setting a mode stands for, and says what each mode does", () => {
  const onChange = vi.fn();
  const config = codex().map((o) => (o.id === "collaboration_mode" ? { ...o, current: "plan" } : o));
  render(<ComposerRow provider="codex" config={config} onChange={onChange} />);
  const mode = screen.getByRole("button", { name: "Mode" });
  expect(mode).toHaveTextContent("Plans only");
  fireEvent.click(mode);
  const list = screen.getByRole("listbox", { name: "Mode" });
  expect(
    within(list)
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toEqual([
    // In the frame's order, each saying what it does in a game; one we have no words for keeps Codex's.
    "Plans onlyPlan before making changes",
    "Asks firstAsks before each change and each command that writes.",
    "On trialNothing in the game's folder changes for good until you keep it. Asks before commands it does not trust.",
    "As Codex is set upUses the permissions configured by Codex",
  ]);
  expect(within(list).getByRole("option", { selected: true })).toHaveTextContent("Plans only");
  fireEvent.click(within(list).getByRole("option", { name: /Asks first/ }));
  expect(onChange.mock.calls).toEqual([
    ["mode", "read-only"],
    ["collaboration_mode", "default"],
  ]);
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("shows no mode for an agent without one, and says a failed refresh with a way to ask again", () => {
  const onRefresh = vi.fn();
  render(
    <ComposerRow
      provider="opencode"
      config={[models(2)]}
      onChange={vi.fn()}
      catalog={{ refreshing: false, error: "offline", onRefresh }}
    />,
  );
  expect(names()).toEqual(["Model"]);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const menu = screen.getByRole("dialog", { name: "Model" });
  expect(menu).toHaveTextContent("Could not refresh models: offline");
  fireEvent.click(within(menu).getByRole("button", { name: "Refresh models" }));
  expect(onRefresh).toHaveBeenCalledOnce();
});

const claude = (current: string) => [
  option("mode", "Mode", "mode", current, [
    ["default", "Default", "Ask before edits and commands"],
    ["acceptEdits", "Accept edits"],
    ["bypassPermissions", "Bypass permissions", "Never ask"],
  ]),
];
const openMode = () => {
  fireEvent.click(screen.getByRole("button", { name: "Mode" }));
  return screen.getByRole("listbox", { name: "Mode" });
};

it("asks in the menu before the mode that never asks, once in a project", () => {
  const onChange = vi.fn();
  const { unmount } = render(<ComposerRow provider="claude" config={claude("default")} onChange={onChange} />);
  let list = openMode();
  const never = within(list).getByRole("option", { name: /Never asks/ });
  expect(never).toHaveTextContent(
    "Changes and runs anything without asking. Changes in the game still wait for your Keep.",
  );
  fireEvent.click(never);
  // Nothing is set yet: the row asks, and the answer that keeps things as they are has the focus.
  expect(onChange).not.toHaveBeenCalled();
  expect(list).toHaveTextContent("Let it work this way in this game?");
  expect(within(list).getByRole("button", { name: "Keep asking" })).toHaveFocus();
  fireEvent.click(within(list).getByRole("button", { name: "Keep asking" }));
  expect(list).not.toHaveTextContent("Let it work this way");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(within(list).getByRole("option", { name: /Never asks/ }));
  fireEvent.click(within(list).getByRole("button", { name: "Allow it here" }));
  expect(onChange.mock.calls).toEqual([["mode", "bypassPermissions"]]);
  expect(screen.queryByRole("listbox")).toBeNull();
  // The yes is the project's: asked no more here, asked again in another.
  unmount();
  onChange.mockClear();
  const again = render(<ComposerRow provider="claude" config={claude("default")} onChange={onChange} />);
  fireEvent.click(within(openMode()).getByRole("option", { name: /Never asks/ }));
  expect(onChange.mock.calls).toEqual([["mode", "bypassPermissions"]]);
  again.unmount();
  onChange.mockClear();
  useProject.setState({ project: { root: "/games/other" } as never });
  render(<ComposerRow provider="claude" config={claude("default")} onChange={onChange} />);
  list = openMode();
  fireEvent.click(within(list).getByRole("option", { name: /Never asks/ }));
  expect(onChange).not.toHaveBeenCalled();
  expect(list).toHaveTextContent("Let it work this way in this game?");
});

it("changes the mode with Shift+Tab from the text, never onto a mode not yet allowed", () => {
  const onChange = vi.fn();
  const row = (current: string) => (
    <div data-agent-composer="">
      <div contentEditable="true" role="textbox" tabIndex={0} suppressContentEditableWarning />
      <ComposerRow provider="claude" config={claude(current)} onChange={onChange} />
    </div>
  );
  const { rerender } = render(row("default"));
  const text = screen.getByRole("textbox");
  const press = () => fireEvent.keyDown(text, { key: "Tab", shiftKey: true });
  press();
  expect(onChange.mock.calls).toEqual([["mode", "acceptEdits"]]);
  rerender(row("acceptEdits"));
  press();
  expect(onChange.mock.calls.at(-1)).toEqual(["mode", "default"]);
  // Elsewhere the key is the browser's.
  onChange.mockClear();
  fireEvent.keyDown(screen.getByRole("button", { name: "Mode" }), { key: "Tab", shiftKey: true });
  expect(onChange).not.toHaveBeenCalled();
  // The menu says the key.
  expect(openMode().parentElement).toHaveTextContent("What its changes become");
});

it("moves through a menu with the arrows and by typing, and Esc puts the caret back in the text", () => {
  render(
    <div data-agent-composer="">
      <div contentEditable="true" role="textbox" tabIndex={0} suppressContentEditableWarning />
      <ComposerRow provider="claude" config={claude("default")} onChange={vi.fn()} />
    </div>,
  );
  const list = openMode();
  const rows = within(list).getAllByRole("option");
  expect(rows[0]).toHaveFocus();
  fireEvent.keyDown(list, { key: "ArrowDown" });
  expect(rows[1]).toHaveFocus();
  fireEvent.keyDown(list, { key: "ArrowUp" });
  fireEvent.keyDown(list, { key: "ArrowUp" });
  expect(rows[2]).toHaveFocus();
  // Typing a mode's first letter goes to it: "o" for On trial.
  fireEvent.keyDown(list, { key: "o" });
  expect(rows[1]).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.getByRole("textbox")).toHaveFocus();
});
