import { describe, expect, it } from "vitest";
import type { AgentConfigOption } from "@/bindings";
import { modeControl, NEVER_DETAIL, nextMode, rowControls } from "./rowControls";
import { useSharedHands } from "./sharedHands";

type Values = [value: string, name: string, description?: string][];
const option = (id: string, category: string, current: string | null, values: Values): AgentConfigOption => ({
  id,
  name: id,
  category,
  description: null,
  current,
  via: "option",
  values: values.map(([value, name, description]) => ({ value, name, description: description ?? null })),
});
const model = option("model", "model", "big", [["big", "Big"]]);
const labels = (provider: string, config: AgentConfigOption[]) =>
  modeControl(provider, config)!.choices.map((c) => c.label);
const chosen = (provider: string, config: AgentConfigOption[]) => {
  const mode = modeControl(provider, config)!;
  return mode.choices.find((c) => c.id === mode.current)?.label ?? null;
};
const sets = (provider: string, config: AgentConfigOption[], label: string) =>
  modeControl(provider, config)!.choices.find((c) => c.label === label)!.set;

// As crates/ide-agent/src/native/claude/settings.rs reports them.
const claude = (current: string, auto = true) =>
  option(
    "mode",
    "mode",
    current,
    (
      [
        ["default", "Default", "Ask before edits and commands"],
        ["acceptEdits", "Accept edits", "Edit files without asking"],
        ["plan", "Plan", "Plan before making changes"],
        ["auto", "Auto", "Claude decides what needs asking"],
        ["bypassPermissions", "Bypass permissions", "Never ask"],
      ] as Values
    ).filter(([value]) => auto || value !== "auto"),
  );
// As crates/ide-agent/src/native/codex/translate.rs reports them.
const codex = (mode: string, collaboration: string) => [
  model,
  option("reasoning_effort", "thought_level", "low", [
    ["low", "Low"],
    ["high", "High"],
  ]),
  option("mode", "mode", mode, [
    ["read-only", "Read Only"],
    ["ask", "Ask"],
    ["auto", "Auto"],
    ["full-access", "Full Access"],
    ["configured", "Configured", "Uses the permissions configured by Codex"],
  ]),
  option("collaboration_mode", "collaboration_mode", collaboration, [
    ["default", "Default", "Execute changes directly"],
    ["plan", "Plan", "Plan before making changes"],
  ]),
];
// As crates/ide-agent/src/native/copilot/models.rs reports them.
const copilot = (mode: string, allowAll: string) => [
  model,
  option("mode", "mode", mode, [
    ["agent", "Agent"],
    ["plan", "Plan"],
    ["autopilot", "Autopilot"],
  ]),
  option("allow_all", "permissions", allowAll, [
    ["on", "On", "Automatically approve all tool, path, and URL requests"],
    ["off", "Off"],
  ]),
];

describe("the composer's row", () => {
  it("has no mode for an agent that reports none: the control is absent", () => {
    const row = rowControls("opencode", [model]);
    expect(row.mode).toBeNull();
    expect(row.effort).toBeNull();
    expect(row.model).toBe(model);
    expect(rowControls("opencode", []).model).toBeNull();
  });

  it("gives the model, the effort and the model's own parameters each a control", () => {
    const effort = option("effort", "thought_level", "low", [["low", "Low"]]);
    const context = option("context_tier", "model_config", "a", [
      ["a", "200K"],
      ["b", "1M"],
    ]);
    const row = rowControls("copilot", [...copilot("agent", "off"), effort, context]);
    expect(row.effort).toBe(effort);
    expect(row.params).toEqual([context]);
    // An effort the model does not have is not a control with nothing in it.
    expect(rowControls("claude", [option("effort", "thought_level", null, [])]).effort).toBeNull();
  });

  it("names Claude's modes by what each does, and leaves out the one its model lacks", () => {
    // In the frame's order: plans, asks, on trial, the agent's others, never.
    expect(labels("claude", [claude("default")])).toEqual([
      "Plans only",
      "Asks first",
      "On trial",
      "Decides when to ask",
      "Never asks",
    ]);
    expect(labels("claude", [claude("default", false)])).not.toContain("Decides when to ask");
    expect(chosen("claude", [claude("acceptEdits")])).toBe("On trial");
    expect(sets("claude", [claude("default")], "Plans only")).toEqual([["mode", "plan"]]);
    // Each row says what the mode really does in a game; a mode we have no words for keeps the
    // agent's own sentence.
    const said = (label: string) =>
      modeControl("claude", [claude("default")])!.choices.find((c) => c.label === label)!.detail;
    expect(said("Asks first")).toBe("Asks before each change and each command.");
    // Plans only changes nothing where the engine holds its hand's own token to reads; with an
    // engine from before, which has only the session's file to give, it says no more than is true.
    expect(said("Plans only")).toBe("Reads the game and plans. Changes nothing.");
    useSharedHands.setState({ shared: true });
    expect(said("Plans only")).toBe("Reads the game and plans. The game refuses its changes.");
    useSharedHands.setState({ shared: false });
    expect(said("On trial")).toBe(
      "Nothing in the game's folder changes for good until you keep it. Asks before commands.",
    );
  });

  it("folds Codex's permissions and its plan switch into one list", () => {
    expect(labels("codex", codex("ask", "default"))).toEqual([
      "Plans only",
      "Asks first",
      "On trial",
      "Edits and runs freely",
      "As Codex is set up",
      "Never asks",
    ]);
    // Codex's own sentences differ from Claude's where its modes do.
    const codexSaid = (label: string) =>
      modeControl("codex", codex("ask", "default"))!.choices.find((c) => c.label === label)!.detail;
    expect(codexSaid("Asks first")).toBe("Asks before each change and each command that writes.");
    expect(codexSaid("On trial")).toBe(
      "Nothing in the game's folder changes for good until you keep it. Asks before commands it does not trust.",
    );
    expect(chosen("codex", codex("configured", "default"))).toBe("As Codex is set up");
    expect(chosen("codex", codex("ask", "plan"))).toBe("Plans only");
    // Planning keeps the permissions it explores with; a permission ends the planning.
    expect(sets("codex", codex("ask", "default"), "Plans only")).toEqual([["collaboration_mode", "plan"]]);
    expect(sets("codex", codex("ask", "plan"), "Asks first")).toEqual([
      ["mode", "read-only"],
      ["collaboration_mode", "default"],
    ]);
    // Nothing is sent for what already holds.
    expect(sets("codex", codex("ask", "plan"), "On trial")).toEqual([["collaboration_mode", "default"]]);
    expect(sets("codex", codex("ask", "default"), "On trial")).toEqual([]);
  });

  it("folds Copilot's Allow All into the list as the mode that never asks", () => {
    expect(labels("copilot", copilot("agent", "off"))).toEqual([
      "Plans only",
      "Asks first",
      "Works unattended",
      "Never asks",
    ]);
    expect(chosen("copilot", copilot("agent", "off"))).toBe("Asks first");
    expect(chosen("copilot", copilot("agent", "on"))).toBe("Never asks");
    // A plan changes nothing and autopilot approves by itself: Allow All has no say in either.
    expect(chosen("copilot", copilot("plan", "on"))).toBe("Plans only");
    expect(chosen("copilot", copilot("autopilot", "on"))).toBe("Works unattended");
    expect(sets("copilot", copilot("agent", "on"), "Asks first")).toEqual([["allow_all", "off"]]);
    expect(sets("copilot", copilot("agent", "on"), "Works unattended")).toEqual([["mode", "autopilot"]]);
    expect(sets("copilot", copilot("plan", "off"), "Never asks")).toEqual([
      ["mode", "agent"],
      ["allow_all", "on"],
    ]);
  });

  it("keeps an unknown agent's own names, and still folds its approvals in", () => {
    // Cursor: its modes over ACP, and the approval policy the client adds.
    const cursor = (mode: string, approval: string) => [
      option("mode", "mode", mode, [
        ["agent", "Agent"],
        ["ask", "Ask"],
        ["plan", "Plan"],
      ]),
      option("approval", "approval", approval, [
        ["ask", "Ask for approval"],
        ["bypass", "Bypass approvals"],
      ]),
    ];
    const mode = modeControl("cursor", cursor("agent", "ask"))!;
    expect(mode.choices.map((c) => [c.label, !!c.verbatim])).toEqual([
      ["Plans only", false],
      ["Agent", true],
      ["Ask", true],
      ["Never asks", false],
    ]);
    expect(chosen("cursor", cursor("agent", "bypass"))).toBe("Never asks");
    expect(chosen("cursor", cursor("ask", "bypass"))).toBe("Ask");
    expect(sets("cursor", cursor("agent", "bypass"), "Agent")).toEqual([["approval", "ask"]]);
  });

  it("makes a mode of an approval policy alone, and of a plan switch alone", () => {
    const access = option("access", "approval", "ask", [
      ["ask", "Ask first"],
      ["bypass", "Full access"],
    ]);
    expect(labels("opencode", [model, access])).toEqual(["Asks first", "Never asks"]);
    expect(chosen("opencode", [model, access])).toBe("Asks first");
    expect(sets("opencode", [model, access], "Never asks")).toEqual([["access", "bypass"]]);
    const plan = option("collaboration_mode", "collaboration_mode", "default", [
      ["default", "Default"],
      ["plan", "Plan"],
    ]);
    expect(labels("other", [plan])).toEqual(["Plans only", "Default"]);
    expect(chosen("other", [plan])).toBe("Default");
  });

  it("names the common modes of agents that speak ACP, by id, however the id is spelled", () => {
    const gemini = option("mode", "mode", "default", [
      ["default", "Default"],
      ["https://example.test/session-modes#auto_edit", "Auto Edit"],
      ["yolo", "YOLO"],
      ["build", "Build"],
    ]);
    expect(modeControl("gemini", [gemini])!.choices.map((c) => [c.label, !!c.verbatim])).toEqual([
      ["Asks first", false],
      ["On trial", false],
      ["Build", true],
      ["Never asks", false],
    ]);
  });

  it("reads the chosen values of a conversation not yet started over the agent's own", () => {
    expect(modeControl("claude", [claude("default")], { mode: "plan" })!.current).toBe("mode:plan");
    // A mode the agent runs but did not list has no row to mark.
    expect(modeControl("claude", [claude("dontAsk")])!.current).toBeNull();
  });

  it("gives the long names a short one for the row, and keeps the whole name for the menu", () => {
    const short = (provider: string, config: AgentConfigOption[]) =>
      Object.fromEntries(modeControl(provider, config)!.choices.map((c) => [c.label, c.short]));
    expect(short("codex", codex("ask", "default"))).toEqual({
      "Asks first": undefined,
      "On trial": undefined,
      "Edits and runs freely": "Edits and runs",
      "Never asks": undefined,
      "As Codex is set up": "Default",
      "Plans only": undefined,
    });
    expect(short("claude", [claude("default")])["Decides when to ask"]).toBe("Decides");
    expect(short("copilot", copilot("agent", "off"))["Works unattended"]).toBe("Unattended");
  });

  it("marks the modes that do not ask, and says what never asking means in our own words", () => {
    const risky = (provider: string, config: AgentConfigOption[]) =>
      modeControl(provider, config)!
        .choices.filter((c) => c.risky)
        .map((c) => c.label);
    expect(risky("claude", [claude("default")])).toEqual(["Never asks"]);
    expect(risky("codex", codex("ask", "default"))).toEqual(["Never asks"]);
    // Autopilot approves everything by itself.
    expect(risky("copilot", copilot("agent", "off"))).toEqual(["Works unattended", "Never asks"]);
    const never = (provider: string, config: readonly AgentConfigOption[]) =>
      modeControl(provider, config)!.choices.find((c) => c.label === "Never asks")!.detail;
    // Claude's and Codex's own, true of them; any other agent's, our words for never asking.
    for (const [provider, config] of [
      ["claude", [claude("default")]],
      ["codex", codex("ask", "default")],
    ] as const)
      expect(never(provider, config)).toBe(
        "Changes and runs anything without asking. Changes in the game still wait for your Keep.",
      );
    expect(never("copilot", copilot("agent", "off"))).toBe(NEVER_DETAIL);
  });

  it("steps to the next mode for the key, past a mode that never asks until it is allowed", () => {
    const next = (current: string, allowed: boolean) =>
      nextMode(modeControl("claude", [claude(current)])!, allowed)?.label ?? null;
    expect(next("default", false)).toBe("On trial");
    expect(next("auto", false)).toBe("Plans only");
    expect(next("auto", true)).toBe("Never asks");
    expect(next("bypassPermissions", false)).toBe("Plans only");
    // From a mode the agent did not list, the first.
    expect(next("dontAsk", false)).toBe("Plans only");
    // The plan switch is a step like any other.
    const codexNext = nextMode(modeControl("codex", codex("configured", "default"))!, false)!;
    expect([codexNext.label, codexNext.set]).toEqual(["Plans only", [["collaboration_mode", "plan"]]]);
    // One mode to be in: nowhere to step.
    const only = option("mode", "mode", "a", [["a", "A"]]);
    expect(nextMode(modeControl("other", [only])!, true)).toBeNull();
  });
});
