import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfigOption, AgentTask } from "@/bindings";

const asked: { command: string; args: string }[] = [];
vi.mock("@/platform/ipc", async (actual) => ({
  ...(await actual<object>()),
  commands: {
    engineRead: (command: string, args: string) => ({ command, args }),
    engineHandMode: (task: string, mode: string, who: string | null) => ({
      command: "hand",
      args: `${task} ${mode} ${who}`,
    }),
  },
  call: async (req: { command: string; args: string }) => {
    asked.push(req);
    return "{}";
  },
}));

const { engineMode } = await import("@/features/agents/rowControls");
const { useAgents } = await import("@/features/agents/store");
const { useParty } = await import("./party");
const { useProject } = await import("@/platform/project");
const { wantedModes, watchHandModes } = await import("./handModes");

const mode = (current: string): AgentConfigOption[] => [
  {
    id: "mode",
    name: "Mode",
    category: "mode",
    description: null,
    current,
    via: "option",
    values: ["default", "acceptEdits", "plan", "auto", "bypassPermissions"].map((value) => ({
      value,
      name: value,
      description: null,
    })),
  } as unknown as AgentConfigOption,
];
const task = (id: string, current: string) =>
  ({ id, provider: "claude", config: mode(current) }) as unknown as AgentTask;

describe("what the engine is told of an agent's mode", () => {
  it("maps the frame's four to the engine's own, and an agent's other modes by what they do", () => {
    expect(engineMode("claude", mode("plan"))).toBe("plan");
    expect(engineMode("claude", mode("default"))).toBe("ask");
    expect(engineMode("claude", mode("acceptEdits"))).toBe("trial");
    expect(engineMode("claude", mode("bypassPermissions"))).toBe("free");
    // Claude's own "Decides when to ask" asks.
    expect(engineMode("claude", mode("auto"))).toBe("ask");
    // An agent with no mode at all: it asks.
    expect(engineMode("claude", [])).toBe("ask");
  });

  it("asks a mode only of an agent's hand that is one of the editor's conversations, and only when it differs", () => {
    const tasks = new Map([
      ["t1", task("t1", "plan")],
      ["t2", task("t2", "acceptEdits")],
    ]);
    const hands = [
      { hand: 0, who: "You", kind: "person" as const, mode: "free" },
      // Starts planning (the safe side) and is lifted to its conversation's mode.
      { hand: 1, who: "Claude", kind: "agent" as const, tag: "t2", mode: "plan" },
      // Already as it should be.
      { hand: 2, who: "Claude", kind: "agent" as const, tag: "t1", mode: "plan" },
      // Not one of ours.
      { hand: 3, who: "Codex", kind: "agent" as const, tag: "elsewhere", mode: "plan" },
      // An engine from before: no mode to set.
      { hand: 4, who: "Claude", kind: "agent" as const, tag: "t1" },
    ];
    expect(wantedModes(hands, tasks)).toEqual([{ hand: 1, mode: "trial" }]);
  });
});

describe("each hand holds its conversation's mode", () => {
  beforeEach(() => {
    asked.length = 0;
    useParty.setState({ hands: null });
    useAgents.setState({ tasks: new Map() });
  });

  it("tells the engine once per change, as a hand joins and as the person picks another mode", () => {
    const stop = watchHandModes();
    useAgents.setState({ tasks: new Map([["t1", task("t1", "acceptEdits")]]) });
    useParty.setState({ hands: [{ hand: 1, who: "Claude", kind: "agent", tag: "t1", mode: "plan" }] });
    // Read again before the engine has answered: not asked twice.
    useParty.setState({ hands: [{ hand: 1, who: "Claude", kind: "agent", tag: "t1", mode: "plan" }] });
    const engine = () => asked.filter((a) => a.command === "session.mode");
    expect(engine()).toEqual([{ command: "session.mode", args: '{"hand":1,"mode":"trial"}' }]);
    // The person picks Plans only.
    useAgents.setState({ tasks: new Map([["t1", task("t1", "plan")]]) });
    useParty.setState({ hands: [{ hand: 1, who: "Claude", kind: "agent", tag: "t1", mode: "trial" }] });
    expect(engine().at(-1)).toEqual({ command: "session.mode", args: '{"hand":1,"mode":"plan"}' });
    expect(engine()).toHaveLength(2);
    stop();
  });

  it("tells the host each conversation's mode, joined or not, once per change", () => {
    const stop = watchHandModes();
    useAgents.setState({
      tasks: new Map([
        ["t1", task("t1", "plan")],
        ["t2", task("t2", "acceptEdits")],
      ]),
    });
    useAgents.setState({
      tasks: new Map([
        ["t1", task("t1", "plan")],
        ["t2", task("t2", "acceptEdits")],
      ]),
    });
    const host = () => asked.filter((a) => a.command === "hand").map((a) => a.args);
    // A planning conversation's server joins planning from its first call, before any hand is seen.
    expect(host()).toEqual(["t1 plan Frost", "t2 trial Frost 2"]);
    useAgents.setState({
      tasks: new Map([
        ["t1", task("t1", "default")],
        ["t2", task("t2", "acceptEdits")],
      ]),
    });
    expect(host()).toEqual(["t1 plan Frost", "t2 trial Frost 2", "t1 ask Frost"]);
    stop();
  });

  it("tells the host the name each conversation's hand joins by: the project's, numbered from the second", () => {
    const stop = watchHandModes();
    useProject.setState({ settings: { plugins: { "coldwave-engine": { agentName: "Mira" } } } } as never);
    useAgents.setState({
      tasks: new Map([
        ["t1", { ...task("t1", "plan"), createdMs: 2 }],
        ["t2", { ...task("t2", "plan"), createdMs: 1 }],
      ]),
    });
    const host = () => asked.filter((a) => a.command === "hand").map((a) => a.args);
    expect(host()).toEqual(["t1 plan Mira 2", "t2 plan Mira"]);
    // The first is archived: the other is the only one at work, and goes by the plain name.
    useAgents.setState({
      tasks: new Map([
        ["t1", { ...task("t1", "plan"), createdMs: 2 }],
        ["t2", { ...task("t2", "plan"), createdMs: 1, status: "archived" }],
      ]),
    });
    expect(host().slice(2)).toEqual(["t1 plan Mira"]);
    useProject.setState({ settings: null } as never);
    stop();
  });
});
