import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAgents } from "@/features/agents/store";
import { provideToolWindowService, type ToolWindowService } from "@/workbench/contributions";
import { notify, useNotifications } from "@/workbench/notificationStore";
import { installAgentBalloons } from "./agentBalloon";
import { useStudioLayout } from "./layout";
import { AGENTS_WINDOW } from "./model";

let columnShown = false;
let stop: () => void = () => {};

const task = (status: string) => ({ id: "A", title: "Make the crate feel lighter", status }) as never;
const asks = () =>
  // As the agents feature says it (features/agents/store.ts, notifyAttention): one balloon per task.
  notify({
    level: "info",
    title: "Make the crate feel lighter",
    body: "Waiting for your answer",
    key: "agent:A",
    group: "tools",
    sticky: true,
    actions: [{ label: "Open", run: () => {} }],
  });
const shown = () => useNotifications.getState().items.filter((n) => n.key === "agent:A" && n.balloon).length;
const setTask = (status: string) => useAgents.setState({ tasks: new Map([["A", task(status)]]) });

beforeEach(() => {
  columnShown = false;
  useNotifications.setState({ items: [] });
  provideToolWindowService({ isVisible: (id: string) => columnShown && id === AGENTS_WINDOW } as ToolWindowService);
  useStudioLayout.setState({ layout: "studio" });
  useAgents.setState({ docked: null, homeOpen: false });
  setTask("needsInput");
  stop = installAgentBalloons();
});

afterEach(() => {
  stop();
  useStudioLayout.setState({ layout: null });
});

describe("an agent's balloon in a game window", () => {
  it("goes when the question is answered, and when the turn ends", () => {
    asks();
    expect(shown()).toBe(1);
    // Answered: the agent works on.
    setTask("running");
    expect(shown()).toBe(0);
    setTask("needsInput");
    asks();
    expect(shown()).toBe(1);
    // The turn is Done without an answer: nothing waits any more.
    setTask("idle");
    expect(shown()).toBe(0);
    // It stays in the list of what happened.
    expect(useNotifications.getState().items.filter((n) => n.key === "agent:A")).toHaveLength(1);
  });

  it("keeps a failure's balloon while the column does not show it", () => {
    setTask("failed");
    notify({ level: "error", title: "Make the crate feel lighter", body: "The agent stopped", key: "agent:A" });
    expect(shown()).toBe(1);
  });

  it("is never drawn over the column that shows its conversation and composer", () => {
    columnShown = true;
    useAgents.setState({ docked: "A" });
    asks();
    expect(shown()).toBe(0);
  });

  it("is left alone outside a game window", () => {
    useStudioLayout.setState({ layout: null });
    asks();
    setTask("running");
    expect(shown()).toBe(1);
  });
});
